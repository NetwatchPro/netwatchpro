# backend/collectors/collector_manager.py
"""
Collector Manager — persistent sessions per device.

One login per switch, shared across:
  - Background polling (60s)
  - On-demand: syslog, MAC table, ARP table, config backup, stats

Session lifecycle:
  - Login on first use
  - Kept alive between polls
  - Auto-reconnect on 401/session expired
  - Logout on shutdown
"""

import asyncio
import logging
from datetime import datetime, timezone
from typing import Dict, Optional, Any

logger = logging.getLogger(__name__)


class ManagedSession:
    """Wraps an AOSCXSession with auto-reconnect."""

    def __init__(self, device_id: int, ip: str, username: str, password: str):
        self.device_id = device_id
        self.ip        = ip
        self.username  = username
        self.password  = password
        self._session  = None
        self._lock     = asyncio.Lock()

    async def get_session(self):
        """Return a live session, reconnecting if needed."""
        from backend.collectors.aoscx_collector import AOSCXSession
        async with self._lock:
            if self._session and self._session._logged_in:
                # Verify session is still alive with a lightweight request
                try:
                    s, _ = await self._session.get("/system?attributes=hostname")
                    if s == 200:
                        return self._session
                    # Session expired — fall through to reconnect
                    logger.info(f"Session check failed ({s}) for {self.ip} — reconnecting")
                except Exception:
                    logger.info(f"Session check error for {self.ip} — reconnecting")
                self._session = None
            # Create new session and login
            logger.info(f"Connecting to {self.ip} (device {self.device_id})")
            self._session = AOSCXSession(self.ip, self.username, self.password)
            ok = await self._session.login()
            if not ok:
                logger.warning(f"Login failed for {self.ip}")
                self._session = None
                return None
            logger.info(f"Session established for {self.ip}")
            return self._session

    async def get(self, path: str):
        """Make a GET request, auto-reconnecting on auth failure or connection reset."""
        session = await self.get_session()
        if not session:
            return 0, {}
        status, data = await session.get(path)
        # Reconnect on auth failure OR connection reset (status 0 = WinError 10054 etc.)
        if status in (401, 403) or status == 0:
            reason = "auth failure" if status in (401, 403) else "connection reset"
            logger.info(f"Session {reason} for {self.ip} — reconnecting")
            async with self._lock:
                self._session = None
            session = await self.get_session()
            if not session:
                return 0, {}
            status, data = await session.get(path)
        return status, data

    async def disconnect(self):
        async with self._lock:
            if self._session:
                try:
                    await self._session.logout()
                except Exception:
                    pass
                self._session = None


class CollectorManager:
    """Manages persistent sessions and poll cache for all devices."""

    def __init__(self, db_session_factory, data_dir=None):
        self.db            = db_session_factory
        self._cache: Dict[int, Any]              = {}
        self._sessions: Dict[int, ManagedSession] = {}
        self._running      = False
        self._session_lock = asyncio.Lock()

    # ── Session access ────────────────────────────────────────────────────────

    async def get_managed_session(self, device_id: int) -> Optional[ManagedSession]:
        """Get or create a persistent managed session for a device."""
        async with self._session_lock:
            if device_id in self._sessions:
                return self._sessions[device_id]

        # Need to create — fetch device credentials
        from backend.database import Device
        from backend.crypto import decrypt
        async with self.db() as session:
            device = await session.get(Device, device_id)
        if not device:
            return None

        username = decrypt(device.backup_username or '')
        password = decrypt(device.backup_password or '')
        if not username or not password:
            return None

        managed = ManagedSession(device_id, device.ip_address, username, password)
        async with self._session_lock:
            self._sessions[device_id] = managed
        return managed

    async def device_get(self, device_id: int, path: str):
        """Make an authenticated GET request for a device using persistent session."""
        managed = await self.get_managed_session(device_id)
        if not managed:
            return 0, {}
        return await managed.get(path)

    # ── Cache access ──────────────────────────────────────────────────────────

    def get_cached(self, device_id: int) -> Optional[Dict]:
        return self._cache.get(device_id)

    def set_cached(self, device_id: int, data: Dict):
        self._cache[device_id] = data

    # ── Polling ───────────────────────────────────────────────────────────────

    def _get_collector_type(self, device) -> str:
        method = (device.backup_method or 'auto').lower()
        vendor = (device.vendor or '').lower()
        has_creds = bool(device.backup_username and device.backup_password)
        is_aoscx  = (method == 'aoscx' or
                     'aruba' in vendor or
                     (method == 'auto' and has_creds))
        if is_aoscx:
            return 'aoscx'
        if device.snmp_community:
            return 'snmp'
        return 'ping'

    async def poll_one(self, device_id: int) -> Optional[Dict]:
        """Poll a single device using persistent session where available."""
        from backend.database import Device
        from backend.crypto import decrypt

        async with self.db() as session:
            device = await session.get(Device, device_id)
        if not device:
            return None

        collector_type = self._get_collector_type(device)

        if collector_type == 'aoscx':
            from backend.collectors.aoscx_collector import poll_switch
            managed = await self.get_managed_session(device_id)
            if not managed:
                return None
            aoscx_session = await managed.get_session()
            if not aoscx_session:
                await self._update_device_status(device_id, 'down', {})
                return None
            try:
                data = await poll_switch(aoscx_session)
                data['polled_at'] = datetime.now(timezone.utc).isoformat()
                self._cache[device_id] = data
                await self._update_device_status(device_id, 'up', data)
                await self._store_port_stats(device_id, data)
                return data
            except Exception as e:
                logger.warning(f"AOS-CX poll {device.hostname}: {e}")
                # Mark session as dead so next call reconnects
                managed._session = None
                return None

        elif collector_type == 'snmp':
            from backend.collectors.snmp_collector_v2 import SNMPCollector
            try:
                data = await SNMPCollector().poll(device)
                if data:
                    data['polled_at'] = datetime.now(timezone.utc).isoformat()
                    self._cache[device_id] = data
                    await self._update_device_status(device_id, 'up', data)
                return data
            except Exception as e:
                logger.warning(f"SNMP poll {device.hostname}: {e}")
                return None

        return None

    async def _update_device_status(self, device_id: int, status: str, data: dict):
        from backend.database import Device
        try:
            async with self.db() as session:
                dev = await session.get(Device, device_id)
                if dev:
                    dev.status    = status
                    dev.last_seen = datetime.now(timezone.utc)
                    sys_info = data.get('system', {})
                    if not dev.model and sys_info.get('platform'):
                        dev.model = sys_info['platform']
                    if sys_info.get('software_version'):
                        dev.os_version = sys_info['software_version']
                    await session.commit()
        except Exception as e:
            logger.debug(f"DB update error: {e}")

    async def start(self, interval: int = 60):
        """Background polling loop."""
        self._running = True
        logger.info("CollectorManager started")
        while self._running:
            try:
                await self._poll_all()
            except Exception as e:
                logger.warning(f"Poll cycle error: {e}")
            await asyncio.sleep(interval)

    def stop(self):
        self._running = False

    async def _poll_all(self):
        from backend.database import Device
        from sqlalchemy import select
        async with self.db() as session:
            result = await session.execute(select(Device))
            devices = result.scalars().all()
        # Poll all devices in parallel — much faster with multiple switches
        async def _safe_poll(device):
            try:
                await self.poll_one(device.id)
            except Exception as e:
                logger.debug(f"Poll error {device.hostname}: {e}")
        await asyncio.gather(*[_safe_poll(d) for d in devices])

    async def _store_port_stats(self, device_id: int, data: dict):
        """Store port counter snapshots and purge data older than 25 hours."""
        from backend.database import PortStat
        import time
        interfaces = data.get("interfaces", [])
        if not interfaces:
            return
        ts = time.time()
        cutoff = ts - (25 * 3600)  # 25 hours
        # Purge at most once per hour (not on every poll of every device)
        do_purge = ts - getattr(self, "_last_ps_purge", 0) > 3600
        if do_purge:
            self._last_ps_purge = ts
        try:
            from sqlalchemy import text
            async with self.db() as session:
                if do_purge:
                    await session.execute(
                        text("DELETE FROM port_stats WHERE ts < :cutoff"),
                        {"cutoff": cutoff}
                    )
                # Insert new snapshots for physical ports only
                for iface in interfaces:
                    if iface.get("type") not in ("system", "lag"):
                        continue
                    session.add(PortStat(
                        device_id = device_id,
                        port_name = iface["name"],
                        ts        = ts,
                        rx_bytes  = iface.get("rx_bytes", 0),
                        tx_bytes  = iface.get("tx_bytes", 0),
                        rx_errors = iface.get("rx_errors", 0),
                        tx_errors = iface.get("tx_errors", 0),
                        rx_drops  = iface.get("rx_drops", 0),
                        tx_drops  = iface.get("tx_drops", 0),
                    ))
                await session.commit()
        except Exception as e:
            logger.warning(f"port_stats store error: {e}")

    async def shutdown(self):

        """Gracefully disconnect all sessions."""
        self.stop()
        async with self._session_lock:
            for managed in self._sessions.values():
                await managed.disconnect()
            self._sessions.clear()
        logger.info("CollectorManager shutdown — all sessions closed")
