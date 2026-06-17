# backend/api/extensions.py
"""
Switch-specific API endpoints.
Handles AOS-CX polling, switch data, and device diagnostics.
"""
import logging
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from backend.database import get_db

logger  = logging.getLogger(__name__)
from backend.auth import get_current_user as _auth_user
router  = APIRouter(dependencies=[Depends(_auth_user)])

_aoscx_collector = None


@router.post("/api/devices/test-snmp")
async def test_snmp(body: dict):
    ip        = body.get("ip", "")
    community = body.get("community", "public")
    if not ip:
        return {"ok": False, "error": "No IP"}
    try:
        from backend.snmp_compat import snmp_get
        result = await snmp_get(ip, community, "1.3.6.1.2.1.1.1.0", "1.3.6.1.2.1.1.5.0")
        if not result or not isinstance(result, dict):
            return {"ok": False, "error": "No response — check IP and community string"}
        sys_descr = next((v for k, v in result.items() if "1.1.0" in k), "")
        sys_name  = next((v for k, v in result.items() if "1.5.0" in k), "")
        return {"ok": True, "sys_descr": str(sys_descr), "sys_name": str(sys_name)}
    except Exception as e:
        return {"ok": False, "error": str(e)}


@router.post("/api/aoscx-probe")
async def aoscx_probe(body: dict):
    ip       = body.get("ip", "")
    username = body.get("username", "")
    password = body.get("password", "")
    if not all([ip, username, password]):
        return {"ok": False, "error": "Missing credentials"}
    try:
        from backend.collectors.aoscx_collector import AOSCXSession
        session = AOSCXSession(ip, username, password)
        if not await session.login():
            return {"ok": False, "error": "Login failed — check credentials and REST API enabled"}
        s, d = await session.get("/system?attributes=hostname,platform_name,software_version")
        await session.logout()
        if s == 200 and isinstance(d, dict):
            return {"ok": True, "hostname": d.get("hostname", ""),
                    "platform": d.get("platform_name", ""), "version": d.get("software_version", "")}
        return {"ok": True, "hostname": "", "platform": "", "version": ""}
    except Exception as e:
        return {"ok": False, "error": str(e)}


@router.get("/api/switches/{device_id}/poll")
async def switch_poll(device_id: int, db: AsyncSession = Depends(get_db)):
    """Return cached AOS-CX data, or poll live if no cache."""
    from backend.database import Device
    device = await db.get(Device, device_id)
    if not device:
        raise HTTPException(404, "Device not found")

    # Return cached data if available
    if _aoscx_collector:
        cached = _aoscx_collector.get_cached(device_id)
        if cached:
            return cached
        # No cache yet — poll live
        result = await _aoscx_collector.poll_one(device_id)
        if result:
            return result

    return {"error": "No data — AOS-CX collector not running or no credentials configured"}


@router.post("/api/switches/{device_id}/refresh")
async def switch_refresh(device_id: int, db: AsyncSession = Depends(get_db)):
    """Force a live poll and update the cache."""
    from backend.database import Device
    device = await db.get(Device, device_id)
    if not device:
        raise HTTPException(404, "Device not found")

    if not _aoscx_collector:
        raise HTTPException(503, "AOS-CX collector not running")

    result = await _aoscx_collector.poll_one(device_id)
    if not result:
        raise HTTPException(500, "Poll failed — check credentials and connectivity")
    return result


@router.get("/api/devices/{device_id}/diagnose")
async def diagnose_device(device_id: int, db: AsyncSession = Depends(get_db)):
    """Test connectivity and show credential status."""
    from backend.database import Device
    from backend.crypto import decrypt, is_encrypted

    device = await db.get(Device, device_id)
    if not device:
        raise HTTPException(404, "Device not found")

    result = {
        "device_id":       device_id,
        "hostname":        device.hostname,
        "ip_address":      device.ip_address,
        "vendor":          device.vendor or "",
        "model":           device.model or "",
        "backup_method":   device.backup_method or "auto",
        "has_username":    bool(device.backup_username),
        "has_password":    bool(device.backup_password),
        "snmp_community":  "set" if device.snmp_community else "not set",
    }

    # Try to decrypt credentials
    try:
        username = decrypt(device.backup_username or "")
        password = decrypt(device.backup_password or "")
        result["credentials_ok"]  = bool(username and password)
        result["username_preview"] = username[:8] + "..." if username else "EMPTY"
    except Exception as e:
        result["credentials_ok"] = False
        result["decrypt_error"]  = str(e)

    # Try AOS-CX login
    if result.get("credentials_ok"):
        try:
            from backend.collectors.aoscx_collector import AOSCXSession
            session = AOSCXSession(device.ip_address, username, password)
            logged_in = await session.login()
            result["login_success"] = logged_in
            if logged_in:
                s, d = await session.get("/system?attributes=hostname,platform_name,software_version")
                if s == 200 and isinstance(d, dict):
                    result["aoscx_hostname"] = d.get("hostname", "")
                    result["aoscx_platform"] = d.get("platform_name", "")
                    result["aoscx_version"]  = d.get("software_version", "")
                await session.logout()
        except Exception as e:
            result["login_success"] = False
            result["login_error"]   = str(e)

    return result


import os
from datetime import datetime, timezone
from pathlib import Path

BACKUP_DIR = Path(os.environ.get('PROGRAMDATA', 'C:/ProgramData')) / 'NetWatch Pro' / 'backups'


@router.get("/api/backups/{device_id}/list")
async def list_backups(device_id: int, db: AsyncSession = Depends(get_db)):
    """List available config backups for a device."""
    from backend.database import Device
    device = await db.get(Device, device_id)
    if not device:
        raise HTTPException(404, "Device not found")

    device_dir = BACKUP_DIR / (device.hostname or str(device_id))
    if not device_dir.exists():
        return []

    backups = []
    for f in sorted(device_dir.glob("*.cfg"), reverse=True):
        stat = f.stat()
        backups.append({
            "filename": f.name,
            "size":     stat.st_size,
            "created":  datetime.fromtimestamp(stat.st_mtime).isoformat(),
        })
    return backups




import json as _notes_json

def _notes_path(device_dir: Path) -> Path:
    return device_dir / 'notes.json'

def _load_notes(device_dir: Path) -> dict:
    p = _notes_path(device_dir)
    if p.exists():
        try:
            return _notes_json.loads(p.read_text())
        except Exception:
            pass
    return {}

def _save_notes(device_dir: Path, notes: dict):
    _notes_path(device_dir).write_text(_notes_json.dumps(notes, indent=2))


@router.get("/api/backups/{device_id}/notes")
async def get_backup_notes(device_id: int, db: AsyncSession = Depends(get_db)):
    from backend.database import Device
    device = await db.get(Device, device_id)
    if not device:
        raise HTTPException(404, "Device not found")
    device_dir = BACKUP_DIR / (device.hostname or str(device_id))
    return _load_notes(device_dir)


@router.post("/api/backups/{device_id}/notes/{filename}")
async def save_backup_note(device_id: int, filename: str, body: dict,
                            db: AsyncSession = Depends(get_db)):
    from backend.database import Device
    device = await db.get(Device, device_id)
    if not device:
        raise HTTPException(404, "Device not found")
    device_dir = BACKUP_DIR / (device.hostname or str(device_id))
    device_dir.mkdir(parents=True, exist_ok=True)
    notes = _load_notes(device_dir)
    notes[filename] = body.get('note', '')
    _save_notes(device_dir, notes)
    return {"ok": True}


@router.post("/api/backups/{device_id}/run-ssh")
async def run_backup_ssh(device_id: int, db: AsyncSession = Depends(get_db)):
    """Fetch running config via SSH and save as CLI text."""
    from backend.database import Device
    from backend.crypto import decrypt
    import asyncio

    device = await db.get(Device, device_id)
    if not device:
        raise HTTPException(404, "Device not found")

    username = decrypt(device.backup_username or "")
    password = decrypt(device.backup_password or "")
    if not username or not password:
        raise HTTPException(400, "No credentials configured")

    try:
        import paramiko, io
        ssh = paramiko.SSHClient()
        ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())

        loop = asyncio.get_event_loop()

        def _ssh_fetch():
            ssh.connect(
                device.ip_address,
                port=device.ssh_port or 22,
                username=username,
                password=password,
                timeout=15,
                look_for_keys=False,
                allow_agent=False,
            )
            stdin, stdout, stderr = ssh.exec_command("show running-config", timeout=30)
            output = stdout.read().decode("utf-8", errors="replace")
            ssh.close()
            return output

        config_text = await loop.run_in_executor(None, _ssh_fetch)

        if not config_text.strip():
            raise HTTPException(500, "SSH returned empty config")

        device_dir = BACKUP_DIR / (device.hostname or str(device_id))
        device_dir.mkdir(parents=True, exist_ok=True)
        filename = datetime.now().strftime("%Y-%m-%d_%H-%M-%S") + "_ssh.cfg"
        filepath = device_dir / filename
        filepath.write_text(config_text, encoding="utf-8")

        logger.info(f"SSH backup saved: {filepath} ({len(config_text)} chars)")
        return {
            "ok":       True,
            "filename": filename,
            "size":     len(config_text),
            "method":   "ssh",
        }

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"SSH backup failed for {device.hostname}: {e}")
        raise HTTPException(500, str(e))


@router.get("/api/backups/{device_id}/file/{filename}")
async def get_backup_file(device_id: int, filename: str, db: AsyncSession = Depends(get_db)):
    """Return the content of a backup file."""
    from backend.database import Device
    from fastapi.responses import PlainTextResponse

    device = await db.get(Device, device_id)
    if not device:
        raise HTTPException(404, "Device not found")

    filepath = BACKUP_DIR / (device.hostname or str(device_id)) / filename
    if not filepath.exists():
        raise HTTPException(404, "Backup file not found")

    return PlainTextResponse(filepath.read_text(encoding="utf-8"))


import json
import asyncio
from datetime import datetime, timedelta
from pathlib import Path
import os

BACKUP_POLICY_FILE = Path(os.environ.get('PROGRAMDATA', 'C:/ProgramData')) / 'NetWatch Pro' / 'backup_policy.json'

_backup_scheduler_task = None


def _load_policy() -> dict:
    if BACKUP_POLICY_FILE.exists():
        try:
            return json.loads(BACKUP_POLICY_FILE.read_text())
        except Exception:
            pass
    return {
        "enabled":        False,
        "days":           [0,1,2,3,4,5,6],
        "time":           "02:00",
        "retention_days": 30,
        "max_backups":    50,
        "device_ids":     [],
        "backup_method":  "ssh",  # SSH only
    }


def _save_policy(policy: dict):
    BACKUP_POLICY_FILE.parent.mkdir(parents=True, exist_ok=True)
    BACKUP_POLICY_FILE.write_text(json.dumps(policy, indent=2))


async def _run_scheduled_backups(db_factory):
    """Background loop — checks schedule every minute and runs backups when due."""
    last_run_date = None
    while True:
        await asyncio.sleep(60)
        try:
            policy = _load_policy()
            if not policy.get("enabled"):
                continue

            now     = datetime.now()
            weekday = now.weekday()  # 0=Mon
            if weekday not in policy.get("days", []):
                continue

            run_time = policy.get("time", "02:00")
            run_h, run_m = map(int, run_time.split(":"))
            if now.hour != run_h or now.minute != run_m:
                continue

            # Only run once per day
            today = now.date()
            if last_run_date == today:
                continue
            last_run_date = today

            logger.info(f"Scheduled backup starting — {len(policy.get('device_ids', []))} devices")
            await _execute_backups(policy.get("device_ids", []), policy, db_factory)

        except Exception as e:
            logger.error(f"Backup scheduler error: {e}")


async def _execute_backups(device_ids: list, policy: dict, db_factory):
    """Run backups for selected devices and apply retention policy."""
    from backend.database import Device
    from backend.crypto import decrypt
    import json as _json

    async with db_factory() as session:
        from sqlalchemy import select
        result = await session.execute(select(Device))
        all_devices = {d.id: d for d in result.scalars().all()}

    ok_count   = 0
    fail_count = 0

    for device_id in device_ids:
        device = all_devices.get(device_id)
        if not device:
            continue
        try:
            username = decrypt(device.backup_username or "")
            password = decrypt(device.backup_password or "")
            if not username or not password:
                logger.warning(f"Scheduled backup: no credentials for {device.hostname}")
                fail_count += 1
                continue

            method = policy.get("backup_method", "ssh")
            device_dir = BACKUP_DIR / (device.hostname or str(device_id))
            device_dir.mkdir(parents=True, exist_ok=True)

            if method == "ssh":
                import paramiko
                def _ssh_backup():
                    ssh = paramiko.SSHClient()
                    ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
                    ssh.connect(device.ip_address, port=device.ssh_port or 22,
                                username=username, password=password,
                                timeout=15, look_for_keys=False, allow_agent=False)
                    _, stdout, _ = ssh.exec_command("show running-config", timeout=30)
                    output = stdout.read().decode("utf-8", errors="replace")
                    ssh.close()
                    return output
                import asyncio as _aio
                config_text = await _aio.get_event_loop().run_in_executor(None, _ssh_backup)
                if not config_text.strip():
                    logger.warning(f"Scheduled SSH backup: empty config for {device.hostname}")
                    fail_count += 1
                    continue
                filename = datetime.now().strftime("%Y-%m-%d_%H-%M-%S") + "_ssh.cfg"
            else:
                aoscx_session = AOSCXSession(device.ip_address, username, password)
                if not await aoscx_session.login():
                    logger.warning(f"Scheduled backup: login failed for {device.hostname}")
                    fail_count += 1
                    continue
                status, config = await aoscx_session.get("/fullconfigs/running-config")
                await aoscx_session.logout()
                if status != 200:
                    logger.warning(f"Scheduled backup: config fetch failed for {device.hostname} (HTTP {status})")
                    fail_count += 1
                    continue
                config_text = _json.dumps(config, indent=2) if isinstance(config, dict) else str(config)
                filename = datetime.now().strftime("%Y-%m-%d_%H-%M-%S") + ".cfg"

            (device_dir / filename).write_text(config_text, encoding="utf-8")
            logger.info(f"Scheduled backup saved: {device.hostname}/{filename}")
            ok_count += 1

            # Apply retention policy
            _apply_retention(device_dir, policy)

        except Exception as e:
            logger.error(f"Scheduled backup failed for {getattr(device, 'hostname', device_id)}: {e}")
            fail_count += 1

    logger.info(f"Scheduled backup complete — {ok_count} OK, {fail_count} failed")


def _apply_retention(device_dir: Path, policy: dict):
    """Delete old backups per retention policy."""
    retention_days = policy.get("retention_days", 30)
    max_backups    = policy.get("max_backups", 50)
    cutoff         = datetime.now() - timedelta(days=retention_days)

    files = sorted(device_dir.glob("*.cfg"), key=lambda f: f.stat().st_mtime, reverse=True)

    for i, f in enumerate(files):
        mtime = datetime.fromtimestamp(f.stat().st_mtime)
        if i >= max_backups or mtime < cutoff:
            try:
                f.unlink()
                logger.debug(f"Retention: deleted {f.name}")
            except Exception:
                pass




@router.get("/api/devices/{device_id}/hw-debug")
async def hw_debug(device_id: int, db: AsyncSession = Depends(get_db)):
    """Debug hardware and syslog paths."""
    from backend.database import Device
    from backend.crypto import decrypt
    from backend.collectors.aoscx_collector import AOSCXSession

    device = await db.get(Device, device_id)
    if not device:
        raise HTTPException(404, "Device not found")

    username = decrypt(device.backup_username or "")
    password = decrypt(device.backup_password or "")
    session  = AOSCXSession(device.ip_address, username, password)
    await session.login()
    if not session._logged_in:
        return {"error": "Login failed"}

    results = {}

    # Test syslog paths
    for path in [
        "/logs/event?count=10",
        "/logs/event",
        "/system/log?count=10",
        "/logs?count=10",
        "/log/event?count=10",
    ]:
        s, d = await session.get(path)
        results[path] = {
            "status": s,
            "type": type(d).__name__,
            "count": len(d) if isinstance(d, (dict,list)) else 0,
            "sample": str(d)[:100] if not isinstance(d, (dict,list)) else str(list(d)[:2])[:100]
        }

    # Test chassis PSU
    s, d = await session.get("/system/subsystems/chassis,1?depth=2")
    if isinstance(d, dict):
        psu_field = d.get("power_supplies")
        results["chassis1_psu_field"] = psu_field
        results["chassis1_state"] = d.get("state")
        # Try fetching first PSU
        if isinstance(psu_field, dict) and psu_field:
            import re
            first_url = next(iter(psu_field.values()))
            m = re.search(r'/rest/v[^/]+(/.*)', first_url)
            if m:
                ps, pd = await session.get(m.group(1))
                results["psu_fetch_status"] = ps
                results["psu_data"] = pd if isinstance(pd, dict) else str(pd)[:200]

    await session.logout()
    return results


# ── Policy endpoints ──────────────────────────────────────────────────────────

@router.get("/api/backup-policy")
async def get_backup_policy():
    return _load_policy()


@router.post("/api/backup-policy")
async def save_backup_policy(body: dict):
    policy = _load_policy()
    policy.update({
        "enabled":        bool(body.get("enabled", False)),
        "days":           body.get("days", [0,1,2,3,4,5,6]),
        "time":           body.get("time", "02:00"),
        "retention_days": int(body.get("retention_days", 30)),
        "max_backups":    int(body.get("max_backups", 50)),
        "device_ids":     [int(x) for x in body.get("device_ids", [])],
        "backup_method":  body.get("backup_method", "ssh"),
    })
    _save_policy(policy)
    return {"ok": True, "policy": policy}


@router.post("/api/backup-policy/run-now")
async def run_policy_now(db: AsyncSession = Depends(get_db)):
    """Manually trigger the scheduled backup for all selected devices."""
    from backend.database import AsyncSessionLocal
    policy = _load_policy()
    if not policy.get("device_ids"):
        return {"ok": False, "error": "No devices selected in policy"}
    asyncio.create_task(_execute_backups(policy["device_ids"], policy, AsyncSessionLocal))
    return {"ok": True, "message": f"Backup started for {len(policy['device_ids'])} devices"}


# ── Syslog — on-demand fetch from AOS-CX REST ────────────────────────────────

SEVERITY_ORDER = {
    'emergency': 0, 'alert': 1, 'critical': 2, 'error': 3,
    'warning': 4, 'notice': 5, 'informational': 6, 'info': 6, 'debug': 7,
}


@router.get("/api/syslog/{device_id}")
async def get_syslog(device_id: int,
                     severity: str = "",
                     search: str = "",
                     db: AsyncSession = Depends(get_db)):
    """Fetch syslog on-demand from AOS-CX switch."""
    from backend.database import Device
    from backend.crypto import decrypt

    device = await db.get(Device, device_id)
    if not device:
        raise HTTPException(404, "Device not found")

    try:
        s, d = await _aoscx_collector.device_get(device_id, "/logs/event")
        if s == 0:
            return []
        logger.info(f"Syslog fetch: status={s} type={type(d).__name__} len={len(d) if isinstance(d,(dict,list)) else 0}")

        logs = []
        if s == 200:
            if isinstance(d, list):
                logs = d
            elif isinstance(d, dict):
                if "entities" in d and isinstance(d["entities"], dict):
                    logs = list(d["entities"].values())
                    logger.info(f"Syslog: got {len(logs)} entries from entities dict")
                elif "entities" in d and isinstance(d["entities"], list):
                    logs = d["entities"]
                    logger.info(f"Syslog: got {len(logs)} entries from entities list")
                else:
                    logs = [v for v in d.values() if isinstance(v, dict)]
                    logger.info(f"Syslog: got {len(logs)} entries from dict values")

        # Priority mapping: 0=emerg,1=alert,2=crit,3=error,4=warn,5=notice,6=info,7=debug
        PRIO_MAP = {
            "0":"emergency","1":"alert","2":"critical","3":"error",
            "4":"warning","5":"notice","6":"informational","7":"debug"
        }
        entries = []
        for entry in logs:
            if not isinstance(entry, dict):
                continue
            # Parse timestamp from microseconds
            ts_raw = entry.get("__REALTIME_TIMESTAMP") or entry.get("_SOURCE_REALTIME_TIMESTAMP") or ""
            try:
                from datetime import datetime, timezone
                ts = datetime.fromtimestamp(int(ts_raw)/1_000_000, tz=timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
            except:
                ts = ts_raw[:19]
            prio    = str(entry.get("PRIORITY", "6"))
            sev     = PRIO_MAP.get(prio, "informational")
            cat     = entry.get("OPS_EVENT_CATEGORY") or entry.get("SYSLOG_IDENTIFIER") or ""
            msg     = entry.get("MESSAGE") or ""
            # Strip "Event|ID|LEVEL|CAT|-|" prefix from message if present
            if msg.startswith("Event|"):
                parts = msg.split("|", 5)
                if len(parts) >= 6:
                    msg = parts[5]
            entries.append({"ts": ts, "severity": sev, "category": cat, "message": msg})

        # Filter severity
        if severity and severity in SEVERITY_ORDER:
            max_level = SEVERITY_ORDER[severity]
            entries = [e for e in entries
                       if SEVERITY_ORDER.get(e["severity"], 6) <= max_level]

        # Filter search
        if search:
            sl = search.lower()
            entries = [e for e in entries
                       if sl in e["message"].lower() or sl in e["category"].lower()]

        return list(reversed(entries))

    except Exception as e:
        logger.error(f"Syslog fetch failed: {e}")
        return []


# Monitoring module — ping-based up/down + port change alerts
# Added to extensions.py

# ── Alert settings per device (stored in JSON file) ──────────────────────────

import json
from pathlib import Path
import os

ALERT_SETTINGS_FILE = Path(os.environ.get('PROGRAMDATA', 'C:/ProgramData')) / 'NetWatch Pro' / 'alert_settings.json'

def _load_alert_settings() -> dict:
    if ALERT_SETTINGS_FILE.exists():
        try:
            return json.loads(ALERT_SETTINGS_FILE.read_text())
        except Exception:
            pass
    return {}

def _save_alert_settings(settings: dict):
    ALERT_SETTINGS_FILE.parent.mkdir(parents=True, exist_ok=True)
    ALERT_SETTINGS_FILE.write_text(json.dumps(settings, indent=2))

def get_device_alert_settings(device_id: int) -> dict:
    s = _load_alert_settings()
    return s.get(str(device_id), {"port_alerts": False, "monitored_ports": []})

def save_device_alert_settings(device_id: int, settings: dict):
    all_settings = _load_alert_settings()
    all_settings[str(device_id)] = settings
    _save_alert_settings(all_settings)


# ── Ping monitor ──────────────────────────────────────────────────────────────

_ping_failures: dict[int, int] = {}   # device_id -> consecutive failure count
_device_states: dict[int, str] = {}   # device_id -> 'up' | 'down'
_port_states:   dict[int, dict] = {}  # device_id -> {port_name: link_state}

async def _ping_host(ip: str) -> bool:
    """Ping a host — returns True if reachable."""
    import asyncio, sys
    if sys.platform == 'win32':
        cmd = ['ping', '-n', '1', '-w', '1000', ip]
    else:
        cmd = ['ping', '-c', '1', '-W', '1', ip]
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL
        )
        await asyncio.wait_for(proc.wait(), timeout=5)
        return proc.returncode == 0
    except Exception:
        return False


async def _create_alert(db_factory, device_id: int, severity: str,
                        category: str, title: str, message: str):
    """Save an alert to the database."""
    from backend.database import Alert, AsyncSessionLocal
    from datetime import datetime
    try:
        async with db_factory() as session:
            alert = Alert(
                device_id=device_id,
                severity=severity,
                category=category,
                title=title,
                message=message,
                source='monitor',
                state='open',
            )
            session.add(alert)
            await session.commit()
        logger.info(f"Alert: [{severity}] {title} — {message}")
        # Fire email notifications
        try:
            await _fire_notifications(device_id, severity, title, message,
                                      title.split(" on ")[-1] if " on " in title else "")
        except Exception as ne:
            logger.error(f"Notification error: {ne}")
    except Exception as e:
        logger.error(f"Failed to create alert: {e}")


async def _run_device_ping(device_id: int, ip: str, hostname: str, db_factory):
    """PRTG-style ping loop — 5 pings per check, warning/error thresholds."""
    logger.info(f"Ping monitor started for {hostname} ({ip})")
    from backend.database import Device
    from datetime import datetime
    failed_checks = 0  # consecutive failed check cycles
    while True:
        try:
            mon = get_device_alert_settings(device_id)
            if not mon.get("ping_enabled", False):
                logger.info(f"Ping monitor stopping for {hostname} — disabled")
                _ping_tasks.pop(device_id, None)
                return
            interval        = mon.get("ping_interval", 60)
            warn_threshold  = mon.get("ping_warn_threshold", 1)
            error_threshold = mon.get("ping_error_threshold", 5)
            prev_state      = _device_states.get(device_id, "unknown")

            # Send 5 pings per check cycle
            results = []
            for _ in range(5):
                results.append(await _ping_host(ip))
                await asyncio.sleep(1)
            check_ok = any(results)  # at least 1 success = check passes

            if check_ok:
                failed_checks = 0
                if prev_state in ("down", "warning"):
                    _device_states[device_id] = "up"
                    await _create_alert(
                        db_factory, device_id, "info", "availability",
                        f"{hostname} is back online",
                        f"{hostname} ({ip}) is responding to ping again"
                    )
                _device_states[device_id] = "up"
                async with db_factory() as session:
                    dev = await session.get(Device, device_id)
                    if dev and dev.status != "up":
                        dev.status = "up"
                        dev.last_seen = datetime.now(timezone.utc)
                        await session.commit()
            else:
                failed_checks += 1
                logger.debug(f"Ping check failed {hostname}: {failed_checks} consecutive")

                if failed_checks >= error_threshold and prev_state != "down":
                    # ERROR state
                    _device_states[device_id] = "down"
                    await _create_alert(
                        db_factory, device_id, "critical", "availability",
                        f"{hostname} is offline",
                        f"{hostname} ({ip}) failed {failed_checks} consecutive ping checks"
                    )
                    async with db_factory() as session:
                        dev = await session.get(Device, device_id)
                        if dev:
                            dev.status = "down"
                            await session.commit()
                elif failed_checks >= warn_threshold and prev_state == "up":
                    # WARNING state
                    _device_states[device_id] = "warning"
                    await _create_alert(
                        db_factory, device_id, "warning", "availability",
                        f"{hostname} ping warning",
                        f"{hostname} ({ip}) failed {failed_checks} ping check(s) — monitoring"
                    )

        except Exception as e:
            logger.error(f"Ping loop error {hostname}: {e}")
        await asyncio.sleep(interval)


_ping_tasks: dict[int, asyncio.Task] = {}


async def _run_ping_monitor(db_factory):
    """Startup loop — launches per-device ping tasks for enabled devices."""
    await asyncio.sleep(10)
    from backend.database import Device
    from sqlalchemy import select
    # Initial scan — start tasks for already-enabled devices
    try:
        async with db_factory() as session:
            result = await session.execute(select(Device))
            devices = result.scalars().all()
        for device in devices:
            mon = get_device_alert_settings(device.id)
            if mon.get("ping_enabled") and device.id not in _ping_tasks:
                task = asyncio.create_task(
                    _run_device_ping(device.id, device.ip_address,
                                    device.hostname, db_factory)
                )
                _ping_tasks[device.id] = task
    except Exception as e:
        logger.error(f"Ping monitor startup error: {e}")
    # Watchdog — check every 60s for newly enabled devices
    while True:
        await asyncio.sleep(60)
        try:
            async with db_factory() as session:
                result = await session.execute(select(Device))
                devices = result.scalars().all()
            for device in devices:
                if not device.ip_address:
                    continue
                mon = get_device_alert_settings(device.id)
                enabled = mon.get("ping_enabled", False)
                has_task = device.id in _ping_tasks
                task_dead = has_task and _ping_tasks[device.id].done()
                if enabled and (not has_task or task_dead):
                    task = asyncio.create_task(
                        _run_device_ping(device.id, device.ip_address,
                                        device.hostname, db_factory)
                    )
                    _ping_tasks[device.id] = task
        except Exception as e:
            logger.error(f"Ping watchdog error: {e}")


async def _run_port_monitor(db_factory):
    """Background loop — checks port state changes using cached poll data.
    No extra AOS-CX logins — reuses AOSCXCollector cache.
    """
    await asyncio.sleep(90)  # wait for AOSCXCollector to populate cache
    while True:
        try:
            from backend.database import Device
            from sqlalchemy import select

            async with db_factory() as session:
                result = await session.execute(select(Device))
                devices = result.scalars().all()

            for device in devices:
                mon = get_device_alert_settings(device.id)
                if not mon.get("port_alerts"):
                    continue

                # Use cached data from AOSCXCollector — no new login
                if _aoscx_collector is None:
                    continue
                cached = _aoscx_collector.get_cached(device.id)
                if not cached:
                    continue

                monitored = mon.get("monitored_ports", [])
                current_ports = {
                    iface["name"]: {
                        "state": iface["link_state"],
                        "desc":  iface.get("description", "").strip()
                    }
                    for iface in cached.get("interfaces", [])
                    if iface.get("type") == "system"
                }

                prev_ports = _port_states.get(device.id)
                if prev_ports is None:
                    # First run — just store baseline, no alerts
                    _port_states[device.id] = current_ports
                    logger.info(f"Port monitor baseline set for {device.hostname} — {len(current_ports)} ports")
                    continue

                for port, info in current_ports.items():
                    if monitored and port not in monitored:
                        continue
                    state = info["state"]
                    desc  = info["desc"]
                    prev_info = prev_ports.get(port)
                    prev_state = prev_info["state"] if isinstance(prev_info, dict) else prev_info
                    if prev_state is None or state == prev_state:
                        continue
                    sev       = "warning" if state == "down" else "info"
                    port_label = f"{port} ({desc})" if desc else port
                    await _create_alert(
                        db_factory, device.id, sev, "port",
                        f"Port {port_label} {state} on {device.hostname}",
                        f"Port {port_label} changed from {prev_state} to {state} on {device.hostname}"
                    )
                    logger.info(f"Port change: {device.hostname} {port} {prev_state}→{state}")

                _port_states[device.id] = current_ports

        except Exception as e:
            logger.error(f"Port monitor error: {e}")

        await asyncio.sleep(65)  # slightly offset from 60s AOSCXCollector poll


# ── Alert API endpoints ───────────────────────────────────────────────────────

@router.get("/api/alerts")
async def get_alerts(
    state: str = "open",
    limit: int = 100,
    db: AsyncSession = Depends(get_db)
):
    """Get alerts, newest first."""
    from backend.database import Alert, Device
    from sqlalchemy import select, desc
    from datetime import datetime, timedelta

    settings = _load_alert_settings()
    monitored_ids = [int(k) for k, v in settings.items()
                     if v.get("ping_enabled") or v.get("port_alerts")]
    if not monitored_ids:
        return []
    cutoff = datetime.now(timezone.utc) - timedelta(days=30)
    q = select(Alert, Device.hostname).join(
        Device, Alert.device_id == Device.id, isouter=True
    ).where(
        Alert.ts >= cutoff,
        Alert.device_id.in_(monitored_ids)
    ).order_by(desc(Alert.ts)).limit(limit)
    if state and state != 'all':
        q = q.where(Alert.state == state)

    result = await db.execute(q)
    rows = result.all()

    return [{
        "id":         a.id,
        "device_id":  a.device_id,
        "hostname":   hostname or "Unknown",
        "severity":   a.severity,
        "category":   a.category,
        "title":      a.title,
        "message":    a.message,
        "state":      a.state,
        "ts":         a.ts.isoformat() if a.ts else "",
        "resolved_at":a.resolved_at.isoformat() if a.resolved_at else None,
    } for a, hostname in rows]


@router.get("/api/alerts/count")
async def get_alert_count(db: AsyncSession = Depends(get_db)):
    """Get count of open alerts for monitored devices only."""
    from backend.database import Alert
    from sqlalchemy import select, func as sqlfunc
    settings = _load_alert_settings()
    monitored_ids = [int(k) for k, v in settings.items()
                     if v.get("ping_enabled") or v.get("port_alerts")]
    if not monitored_ids:
        return {"count": 0}
    result = await db.execute(
        select(sqlfunc.count()).where(
            Alert.state == 'open',
            Alert.device_id.in_(monitored_ids)
        )
    )
    return {"count": result.scalar() or 0}


@router.post("/api/alerts/{alert_id}/acknowledge")
async def acknowledge_alert(alert_id: int, db: AsyncSession = Depends(get_db)):
    from backend.database import Alert
    from datetime import datetime
    alert = await db.get(Alert, alert_id)
    if not alert:
        raise HTTPException(404, "Alert not found")
    alert.state = 'acknowledged'
    alert.ack_at = datetime.now(timezone.utc)
    await db.commit()
    return {"ok": True}


@router.post("/api/alerts/{alert_id}/resolve")
async def resolve_alert(alert_id: int, db: AsyncSession = Depends(get_db)):
    from backend.database import Alert
    from datetime import datetime
    alert = await db.get(Alert, alert_id)
    if not alert:
        raise HTTPException(404, "Alert not found")
    alert.state = 'resolved'
    alert.resolved_at = datetime.now(timezone.utc)
    await db.commit()
    return {"ok": True}


@router.post("/api/alerts/resolve-all")
async def resolve_all_alerts(db: AsyncSession = Depends(get_db)):
    from backend.database import Alert
    from sqlalchemy import update
    from datetime import datetime
    await db.execute(
        update(Alert).where(Alert.state == 'open').values(
            state='resolved', resolved_at=datetime.now(timezone.utc)
        )
    )
    await db.commit()
    return {"ok": True}


# ── Monitoring config endpoints ──────────────────────────────────────────────

@router.get("/api/monitoring")
async def get_all_monitoring():
    return _load_alert_settings()


@router.get("/api/devices/{device_id}/monitoring")
async def get_device_monitoring(device_id: int):
    s = get_device_alert_settings(device_id)
    return {
        "ping_enabled":         s.get("ping_enabled", False),
        "ping_interval":         s.get("ping_interval", 60),
        "ping_warn_threshold":   s.get("ping_warn_threshold", 1),
        "ping_error_threshold":  s.get("ping_error_threshold", 5),
        "port_alerts":           s.get("port_alerts", False),
        "monitored_ports":       s.get("monitored_ports", []),
        "notification_profile":  s.get("notification_profile", None),
    }


@router.post("/api/devices/{device_id}/monitoring")
async def save_device_monitoring(device_id: int, body: dict,
                                 db: AsyncSession = Depends(get_db)):
    from backend.database import Device
    settings = {
        "ping_enabled":         bool(body.get("ping_enabled", False)),
        "ping_interval":         int(body.get("ping_interval", 60)),
        "ping_warn_threshold":   int(body.get("ping_warn_threshold", 1)),
        "ping_error_threshold":  int(body.get("ping_error_threshold", 5)),
        "port_alerts":           bool(body.get("port_alerts", False)),
        "monitored_ports":       body.get("monitored_ports", []),
        "notification_profile":  body.get("notification_profile", None),
    }
    save_device_alert_settings(device_id, settings)
    # Start ping task immediately if enabled and not already running
    if settings["ping_enabled"]:
        task = _ping_tasks.get(device_id)
        if not task or task.done():
            device = await db.get(Device, device_id)
            if device:
                from backend.database import AsyncSessionLocal
                t = asyncio.create_task(
                    _run_device_ping(device_id, device.ip_address,
                                    device.hostname, AsyncSessionLocal)
                )
                _ping_tasks[device_id] = t
                logger.info(f"Ping task started for {device.hostname}")
    return {"ok": True}


@router.get("/api/devices/{device_id}/alert-settings")
async def get_alert_settings(device_id: int):
    return get_device_alert_settings(device_id)


@router.post("/api/devices/{device_id}/alert-settings")
async def save_alert_settings_endpoint(device_id: int, body: dict):
    save_device_alert_settings(device_id, body)
    return {"ok": True}


# ── Email notification system ─────────────────────────────────────────────────

import json
from pathlib import Path
import os

SMTP_CONFIG_FILE   = Path(os.environ.get('PROGRAMDATA', 'C:/ProgramData')) / 'NetWatch Pro' / 'smtp_config.json'
NOTIF_PROFILE_FILE = Path(os.environ.get('PROGRAMDATA', 'C:/ProgramData')) / 'NetWatch Pro' / 'notif_profiles.json'

SMTP_PROVIDERS = {
    'office365': {'host': 'smtp.office365.com', 'port': 587, 'tls': 'starttls'},
    'gmail':     {'host': 'smtp.gmail.com',      'port': 587, 'tls': 'starttls'},
    'custom':    {'host': '',                     'port': 587, 'tls': 'starttls'},
}


def _load_smtp_config() -> dict:
    if SMTP_CONFIG_FILE.exists():
        try:
            return json.loads(SMTP_CONFIG_FILE.read_text())
        except Exception:
            pass
    return {
        'host':      '',
        'port':      587,
        'tls':       'starttls',
        'username':  '',
        'password':  '',
        'from_addr': '',
        'enabled':   False,
    }


def _save_smtp_config(cfg: dict):
    SMTP_CONFIG_FILE.parent.mkdir(parents=True, exist_ok=True)
    SMTP_CONFIG_FILE.write_text(json.dumps(cfg, indent=2))


def _load_profiles() -> dict:
    if NOTIF_PROFILE_FILE.exists():
        try:
            return json.loads(NOTIF_PROFILE_FILE.read_text())
        except Exception:
            pass
    return {}


def _save_profiles(profiles: dict):
    NOTIF_PROFILE_FILE.parent.mkdir(parents=True, exist_ok=True)
    NOTIF_PROFILE_FILE.write_text(json.dumps(profiles, indent=2))


async def _send_alert_email(alert_title: str, alert_message: str,
                             severity: str, hostname: str, recipients: list):
    """Send alert email via configured SMTP. Runs in thread executor."""
    import asyncio
    loop = asyncio.get_event_loop()
    await loop.run_in_executor(
        None, _send_email_sync, alert_title, alert_message, severity, hostname, recipients
    )


def _send_email_sync(title: str, message: str, severity: str,
                     hostname: str, recipients: list):
    """Synchronous email send — called via executor."""
    import smtplib
    import ssl
    from email.mime.text import MIMEText
    from email.mime.multipart import MIMEMultipart
    from backend.crypto import decrypt

    cfg = _load_smtp_config()
    if not cfg.get('enabled'):
        return
    if not cfg.get('username') or not cfg.get('password'):
        return

    username = decrypt(cfg['username']) or cfg['username']
    password = decrypt(cfg['password'])
    if not password:
        logger.error("Email: cannot decrypt SMTP password")
        return

    from_addr = cfg.get('from_addr') or username
    host      = cfg.get('host', 'smtp.office365.com')
    port      = int(cfg.get('port', 587))

    sev_emoji = {'critical': '🔴', 'warning': '🟡', 'info': '🟢'}.get(severity, '⚪')

    msg = MIMEMultipart('alternative')
    msg['Subject'] = f"{sev_emoji} NetWatch Alert: {title}"
    msg['From']    = from_addr
    msg['To']      = ', '.join(recipients)

    body = f"""NetWatch Pro Alert

Severity: {severity.upper()}
Device:   {hostname}
Alert:    {title}

{message}

---
NetWatch Pro Network Monitoring
"""
    msg.attach(MIMEText(body, 'plain'))

    try:
        context = ssl.create_default_context()
        with smtplib.SMTP(host, port, timeout=10) as server:
            server.ehlo()
            server.starttls(context=context)
            server.ehlo()
            server.login(username, password)
            server.sendmail(from_addr, recipients, msg.as_string())
        logger.info(f"Alert email sent to {recipients}: {title}")
    except Exception as e:
        logger.error(f"Email send failed: {e}")


async def _fire_notifications(device_id: int, severity: str,
                               title: str, message: str, hostname: str):
    """Check if device has a notification profile and send email if warranted."""
    mon = get_device_alert_settings(device_id)
    profile_id = mon.get('notification_profile')
    if not profile_id:
        return

    profiles = _load_profiles()
    profile  = profiles.get(str(profile_id))
    if not profile:
        return

    # Check if this severity triggers this profile
    trigger_warning  = profile.get('trigger_warning', False)
    trigger_critical = profile.get('trigger_critical', True)
    trigger_recovery = profile.get('trigger_recovery', True)
    if severity == 'warning'  and not trigger_warning:
        return
    if severity == 'critical' and not trigger_critical:
        return
    if severity == 'info' and not trigger_recovery:
        return  # recovery emails disabled for this profile

    recipients = [r.strip() for r in profile.get('recipients', '').split(',') if r.strip()]
    if not recipients:
        return

    await _send_alert_email(title, message, severity, hostname, recipients)


# ── SMTP config endpoints ──────────────────────────────────────────────────────

@router.get("/api/smtp-config")
async def get_smtp_config():
    cfg = _load_smtp_config()
    # Mask password
    safe = dict(cfg)
    safe['password'] = 'has_password' if cfg.get('password') else ''
    return safe


@router.post("/api/smtp-config")
async def save_smtp_config(body: dict):
    from backend.crypto import encrypt
    cfg = _load_smtp_config()
    cfg['host']     = body.get('host', '')
    cfg['port']     = int(body.get('port', 587))
    cfg['tls']      = body.get('tls', 'starttls')
    cfg['from_addr']= body.get('from_addr', '')
    cfg['enabled']  = bool(body.get('enabled', False))
    # Only update username/password if provided
    if body.get('username') and body['username'] != 'has_password':
        from backend.crypto import is_encrypted
        u = body['username']
        cfg['username'] = u if is_encrypted(u) else encrypt(u)
    if body.get('password') and body['password'] != 'has_password':
        from backend.crypto import is_encrypted
        p = body['password']
        cfg['password'] = p if is_encrypted(p) else encrypt(p)
    _save_smtp_config(cfg)
    return {"ok": True}


@router.post("/api/smtp-test")
async def test_smtp(body: dict):
    """Send a test email."""
    import smtplib, ssl, asyncio
    from email.mime.text import MIMEText
    from backend.crypto import decrypt

    cfg      = _load_smtp_config()
    to_addr  = body.get("to", "")
    if not to_addr:
        return {"ok": False, "error": "No recipient address provided"}

    username = decrypt(cfg.get("username", "")) or ""
    password = decrypt(cfg.get("password", "")) or ""

    # Allow overriding with new creds from body
    if body.get("username") and body["username"] != "has_password" and not body["username"].startswith("nwenc:"):
        username = body["username"]
    if body.get("password") and body["password"] != "has_password" and not body["password"].startswith("nwenc:"):
        password = body["password"]

    if not username or not password:
        return {"ok": False, "error": "SMTP credentials not configured — enter username and password"}

    host      = (body.get("host") or cfg.get("host", "")).strip()
    port      = int(body.get("port") or cfg.get("port") or 587)
    tls       = body.get("tls") or cfg.get("tls", "starttls")
    from_addr = (body.get("from_addr") or cfg.get("from_addr") or username).strip()

    if not host:
        return {"ok": False, "error": "SMTP host not configured"}

    logger.info(f"SMTP test: connecting to {host}:{port} tls={tls} user={username[:20]}")

    def _send():
        try:
            context = ssl.create_default_context()
            if tls == "ssl":
                server = smtplib.SMTP_SSL(host, port, timeout=15, context=context)
            else:
                server = smtplib.SMTP(host, port, timeout=15)
                server.ehlo()
                if tls == "starttls":
                    server.starttls(context=context)
                    server.ehlo()
            server.login(username, password)
            msg = MIMEText("This is a test email from NetWatch Pro. Email alerts are configured correctly.")
            msg["Subject"] = "NetWatch Pro - Test Email"
            msg["From"]    = from_addr
            msg["To"]      = to_addr
            server.sendmail(from_addr, [to_addr], msg.as_string())
            server.quit()
            return {"ok": True, "message": f"Test email sent to {to_addr}"}
        except smtplib.SMTPAuthenticationError as e:
            return {"ok": False, "error": f"Authentication failed: {e.smtp_error.decode() if hasattr(e.smtp_error,'decode') else str(e)}"}
        except smtplib.SMTPConnectError as e:
            return {"ok": False, "error": f"Cannot connect to {host}:{port} — {e}"}
        except ConnectionRefusedError:
            return {"ok": False, "error": f"Connection refused to {host}:{port}"}
        except TimeoutError:
            return {"ok": False, "error": f"Connection timed out to {host}:{port}"}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    loop = asyncio.get_event_loop()
    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(None, _send),
            timeout=20
        )
        logger.info(f"SMTP test result: {result}")
        return result
    except asyncio.TimeoutError:
        return {"ok": False, "error": f"Connection timed out after 20s — check host/port"}


# ── Notification profile endpoints ────────────────────────────────────────────

@router.get("/api/notification-profiles")
async def get_notification_profiles():
    return _load_profiles()


@router.post("/api/notification-profiles")
async def save_notification_profile(body: dict):
    profiles = _load_profiles()
    import time
    profile_id = str(body.get('id') or int(time.time()))
    profiles[profile_id] = {
        'id':               profile_id,
        'name':             body.get('name', 'New Profile'),
        'recipients':       body.get('recipients', ''),
        'trigger_warning':  bool(body.get('trigger_warning', False)),
        'trigger_critical': bool(body.get('trigger_critical', True)),
        'trigger_recovery': bool(body.get('trigger_recovery', True)),
    }
    _save_profiles(profiles)
    return {"ok": True, "id": profile_id, "profile": profiles[profile_id]}


@router.delete("/api/notification-profiles/{profile_id}")
async def delete_notification_profile(profile_id: str):
    profiles = _load_profiles()
    profiles.pop(profile_id, None)
    _save_profiles(profiles)
    return {"ok": True}



# ── MAC Table + ARP Table ─────────────────────────────────────────────────────

@router.get("/api/switches/{device_id}/mac-table")
async def get_mac_table(device_id: int, db: AsyncSession = Depends(get_db)):
    """Fetch MAC address table from switch across all VLANs."""
    from backend.database import Device
    from backend.crypto import decrypt
    import re

    device = await db.get(Device, device_id)
    if not device:
        raise HTTPException(404, "Device not found")

    # Get VLANs from poll cache
    cached   = _aoscx_collector.get_cached(device_id) if _aoscx_collector else None
    vlan_ids = [v['id'] for v in (cached or {}).get('vlans', [])] if cached else []

    # If no cache, fetch VLANs via persistent session
    if not vlan_ids:
        s, d = await _aoscx_collector.device_get(device_id, "/system/vlans?depth=1")
        if s == 200 and isinstance(d, dict):
            vlan_ids = [int(k) for k in d.keys() if str(k).isdigit()]

    entries = []
    for vlan_id in vlan_ids[:20]:
        s, d = await _aoscx_collector.device_get(
            device_id, f"/system/vlans/{vlan_id}/macs?depth=2")
        if s != 200 or not isinstance(d, dict):
            continue
        for key, val in d.items():
            if not isinstance(val, dict):
                continue
            # key format: "dynamic,mac_addr"
            parts = key.split(',', 1)
            mac_type = parts[0] if len(parts) > 1 else 'unknown'
            mac_addr = parts[1] if len(parts) > 1 else key
            # Get port from val
            port = ''
            port_dict = val.get('port', {})
            if isinstance(port_dict, dict) and port_dict:
                port = next(iter(port_dict.keys()), '')
            entries.append({
                'mac':   mac_addr,
                'vlan':  vlan_id,
                'type':  mac_type,
                'port':  port,
            })

    # Sort by VLAN then MAC
    entries.sort(key=lambda e: (e['vlan'], e['mac']))
    return entries


@router.get("/api/switches/{device_id}/arp-table")
async def get_arp_table(device_id: int, db: AsyncSession = Depends(get_db)):
    """Fetch ARP table from switch."""
    from backend.database import Device
    from backend.crypto import decrypt

    device = await db.get(Device, device_id)
    if not device:
        raise HTTPException(404, "Device not found")

    s, d = await _aoscx_collector.device_get(
        device_id, "/system/vrfs/default/neighbors?depth=2")

    if s != 200 or not isinstance(d, dict):
        return []

    entries = []
    for key, val in d.items():
        if not isinstance(val, dict):
            continue
        # Get port name
        port = ''
        phy = val.get('phy_port', {})
        if isinstance(phy, dict) and phy:
            port = next(iter(phy.keys()), '')
        entries.append({
            'ip':   val.get('ip_address', ''),
            'mac':  val.get('mac', ''),
            'type': val.get('from', 'dynamic'),
            'port': port,
        })

    entries.sort(key=lambda e: e['ip'])
    return entries


@router.get("/api/switches/{device_id}/port-history")
async def port_history(device_id: int, port: str = "", hours: int = 1,
                       db: AsyncSession = Depends(get_db)):
    """
    Return time-series Mbps rates for a port (or all ports for top talkers).
    Calculates rate from counter deltas between consecutive polls.
    """
    from sqlalchemy import text
    import time

    cutoff = time.time() - (hours * 3600)

    if port:
        # Single port history
        rows = await db.execute(
            text("SELECT ts, rx_bytes, tx_bytes, rx_errors, tx_errors "
                 "FROM port_stats WHERE device_id=:did AND port_name=:port AND ts>=:cutoff "
                 "ORDER BY ts ASC"),
            {"did": device_id, "port": port, "cutoff": cutoff}
        )
        rows = rows.fetchall()
        if len(rows) < 2:
            return {"port": port, "points": []}

        points = []
        for i in range(1, len(rows)):
            prev, curr = rows[i-1], rows[i]
            dt = curr.ts - prev.ts
            if dt <= 0:
                continue
            rx_mbps = max(0, (curr.rx_bytes - prev.rx_bytes) * 8 / dt / 1_000_000)
            tx_mbps = max(0, (curr.tx_bytes - prev.tx_bytes) * 8 / dt / 1_000_000)
            points.append({
                "ts":      int(curr.ts * 1000),  # ms for JS Date
                "rx_mbps": round(rx_mbps, 3),
                "tx_mbps": round(tx_mbps, 3),
            })
        return {"port": port, "points": points}

    else:
        # Top talkers — avg Mbps per port over the window.
        # Uses the FIRST and LAST sample by timestamp (not MIN/MAX of the
        # counter values, which produces garbage if counters reset mid-window
        # e.g. after a switch reboot).
        rows = await db.execute(
            text(
                "SELECT port_name, rx_bytes, tx_bytes, ts, rn_a, rn_d FROM ("
                "  SELECT port_name, rx_bytes, tx_bytes, ts,"
                "    ROW_NUMBER() OVER (PARTITION BY port_name ORDER BY ts ASC)  AS rn_a,"
                "    ROW_NUMBER() OVER (PARTITION BY port_name ORDER BY ts DESC) AS rn_d"
                "  FROM port_stats WHERE device_id=:did AND ts>=:cutoff"
                ") WHERE rn_a = 1 OR rn_d = 1"
            ),
            {"did": device_id, "cutoff": cutoff}
        )
        rows = rows.fetchall()
        first, last = {}, {}
        for r in rows:
            if r.rn_a == 1:
                first[r.port_name] = r
            if r.rn_d == 1:
                last[r.port_name] = r

        talkers = []
        for port, f in first.items():
            l = last.get(port)
            if not l:
                continue
            dt = l.ts - f.ts
            if dt <= 0:
                continue
            d_rx = l.rx_bytes - f.rx_bytes
            d_tx = l.tx_bytes - f.tx_bytes
            # Counter reset mid-window (reboot/clear): last < first.
            # The last sample IS the bytes accumulated since the reset,
            # so use it as the delta rather than producing a huge negative.
            if d_rx < 0:
                d_rx = l.rx_bytes
            if d_tx < 0:
                d_tx = l.tx_bytes
            rx_mbps = d_rx * 8 / dt / 1_000_000
            tx_mbps = d_tx * 8 / dt / 1_000_000
            talkers.append({
                "port":       port,
                "rx_mbps":    round(rx_mbps, 3),
                "tx_mbps":    round(tx_mbps, 3),
                "total_mbps": round(rx_mbps + tx_mbps, 3),
            })
        talkers.sort(key=lambda x: x["total_mbps"], reverse=True)
        return {"talkers": talkers[:20]}



@router.get("/api/system/cert-info")
async def cert_info():
    """Return TLS certificate details."""
    from backend.ssl_cert import get_cert_info
    return get_cert_info()


@router.get("/api/switches/{device_id}/port-history-batch")
async def port_history_batch(device_id: int, hours: int = 1,
                             db: AsyncSession = Depends(get_db)):
    """
    Time-series Mbps for ALL ports in one response: {port: [{ts, rx_mbps, tx_mbps}]}.
    Replaces N separate /port-history calls from the sparkline fetch.
    """
    from sqlalchemy import text
    import time

    cutoff = time.time() - (hours * 3600)
    rows = await db.execute(
        text("SELECT port_name, ts, rx_bytes, tx_bytes FROM port_stats "
             "WHERE device_id=:did AND ts>=:cutoff "
             "ORDER BY port_name, ts ASC"),
        {"did": device_id, "cutoff": cutoff}
    )
    rows = rows.fetchall()

    result: dict = {}
    prev = None
    for r in rows:
        if prev is not None and prev.port_name == r.port_name:
            dt = r.ts - prev.ts
            if dt > 0:
                rx_mbps = max(0, (r.rx_bytes - prev.rx_bytes) * 8 / dt / 1_000_000)
                tx_mbps = max(0, (r.tx_bytes - prev.tx_bytes) * 8 / dt / 1_000_000)
                result.setdefault(r.port_name, []).append({
                    "ts":      int(r.ts * 1000),
                    "rx_mbps": round(rx_mbps, 3),
                    "tx_mbps": round(tx_mbps, 3),
                })
        prev = r
    # Drop ports with fewer than 2 rate points (matches old behavior)
    return {"ports": {k: v for k, v in result.items() if len(v) > 1}}


def create_extensions(app, aoscx_collector=None, db_factory=None, **kwargs):
    """Mount extension routes onto the FastAPI app."""
    global _aoscx_collector
    _aoscx_collector = aoscx_collector
    app.include_router(router)
    # Start backup scheduler
    if db_factory:
        @app.on_event("startup")
        async def start_scheduler():
            asyncio.create_task(_run_scheduled_backups(db_factory))
            asyncio.create_task(_run_ping_monitor(db_factory))
            asyncio.create_task(_run_port_monitor(db_factory))
    logger.info("Extension routes mounted")