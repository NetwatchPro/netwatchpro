# backend/collectors/snmp_collector_v2.py
"""
SNMP collector — cross-vendor support using standard MIBs.

Uses numeric OIDs only (no MIB files needed):
- IF-MIB: interfaces, counters, speed
- LLDP-MIB: neighbors
- BRIDGE-MIB: MAC table
- IP-MIB: ARP table
- SNMPv2-MIB: system info

Supports SNMPv2c. SNMPv3 can be added later.
"""

import asyncio
import logging
from typing import Any, Dict, List, Optional, Tuple

from backend.collectors.base_collector import (
    BaseCollector, make_interface, make_vlan,
    make_lldp_neighbor, make_poll_result
)

logger = logging.getLogger(__name__)

# ── OIDs ─────────────────────────────────────────────────────────────────────

OID_SYS_DESCR    = '1.3.6.1.2.1.1.1.0'
OID_SYS_NAME     = '1.3.6.1.2.1.1.5.0'
OID_SYS_UPTIME   = '1.3.6.1.2.1.1.3.0'

# IF-MIB
OID_IF_DESCR     = '1.3.6.1.2.1.2.2.1.2'
OID_IF_TYPE      = '1.3.6.1.2.1.2.2.1.3'
OID_IF_SPEED     = '1.3.6.1.2.1.2.2.1.5'
OID_IF_PHYS_ADDR = '1.3.6.1.2.1.2.2.1.6'
OID_IF_ADMIN     = '1.3.6.1.2.1.2.2.1.7'
OID_IF_OPER      = '1.3.6.1.2.1.2.2.1.8'
OID_IF_IN_OCT    = '1.3.6.1.2.1.2.2.1.10'
OID_IF_IN_ERR    = '1.3.6.1.2.1.2.2.1.14'
OID_IF_OUT_OCT   = '1.3.6.1.2.1.2.2.1.16'
OID_IF_OUT_ERR   = '1.3.6.1.2.1.2.2.1.20'

# IF-MIB high-speed (64-bit)
OID_IF_HC_IN     = '1.3.6.1.2.1.31.1.1.1.6'
OID_IF_HC_OUT    = '1.3.6.1.2.1.31.1.1.1.10'
OID_IF_NAME      = '1.3.6.1.2.1.31.1.1.1.1'
OID_IF_ALIAS     = '1.3.6.1.2.1.31.1.1.1.18'
OID_IF_HC_SPEED  = '1.3.6.1.2.1.31.1.1.1.15'  # ifHighSpeed (Mbps)

# LLDP-MIB
OID_LLDP_REM_CHASSIS_ID   = '1.0.8802.1.1.2.1.4.1.1.5'
OID_LLDP_REM_PORT_ID      = '1.0.8802.1.1.2.1.4.1.1.7'
OID_LLDP_REM_PORT_DESC    = '1.0.8802.1.1.2.1.4.1.1.8'
OID_LLDP_REM_SYS_NAME     = '1.0.8802.1.1.2.1.4.1.1.9'
OID_LLDP_REM_MGMT_ADDR    = '1.0.8802.1.1.2.1.4.2.1.4'
OID_LLDP_LOC_PORT_ID      = '1.0.8802.1.1.2.1.3.7.1.3'


async def _snmp_walk(host: str, community: str, oid: str,
                     timeout: int = 5, retries: int = 2) -> dict:
    """Walk an OID table, returns {index: value}."""
    try:
        from pysnmp.hlapi.asyncio import (
            getCmd, nextCmd, SnmpEngine, CommunityData,
            UdpTransportTarget, ContextData, ObjectType, ObjectIdentity
        )
        engine    = SnmpEngine()
        community_data = CommunityData(community, mpModel=1)
        transport = UdpTransportTarget((host, 161), timeout=timeout, retries=retries)
        ctx       = ContextData()
        results   = {}
        base_oid  = ObjectIdentity(oid)

        async for (err_ind, err_st, err_idx, var_binds) in nextCmd(
            engine, community_data, transport, ctx,
            ObjectType(base_oid),
            lexicographicMode=False
        ):
            if err_ind:
                break
            for var_bind in var_binds:
                full_oid = str(var_bind[0])
                if not full_oid.startswith(oid):
                    break
                index = full_oid[len(oid)+1:]
                val   = var_bind[1]
                # Convert value to Python type
                try:
                    results[index] = int(val)
                except Exception:
                    try:
                        results[index] = str(val)
                    except Exception:
                        results[index] = bytes(val).hex() if hasattr(val, '__bytes__') else str(val)
        return results
    except ImportError:
        logger.warning("pysnmp not installed — SNMP collection unavailable")
        return {}
    except Exception as e:
        logger.debug(f"SNMP walk {host} {oid}: {e}")
        return {}


async def _snmp_get(host: str, community: str, *oids: str,
                    timeout: int = 5) -> dict:
    """Get specific OIDs, returns {oid: value}."""
    try:
        from pysnmp.hlapi.asyncio import (
            getCmd, SnmpEngine, CommunityData,
            UdpTransportTarget, ContextData, ObjectType, ObjectIdentity
        )
        engine    = SnmpEngine()
        community_data = CommunityData(community, mpModel=1)
        transport = UdpTransportTarget((host, 161), timeout=timeout, retries=1)
        ctx       = ContextData()
        obj_types = [ObjectType(ObjectIdentity(o)) for o in oids]

        err_ind, err_st, err_idx, var_binds = await getCmd(
            engine, community_data, transport, ctx, *obj_types
        )
        if err_ind:
            return {}
        results = {}
        for vb in var_binds:
            oid_str = str(vb[0])
            try:
                results[oid_str] = int(vb[1])
            except Exception:
                results[oid_str] = str(vb[1])
        return results
    except Exception as e:
        logger.debug(f"SNMP get {host}: {e}")
        return {}


def _mac_hex(val) -> str:
    """Convert SNMP MAC address value to xx:xx:xx:xx:xx:xx string."""
    if isinstance(val, str):
        if ':' in val or len(val) == 12:
            return val
        try:
            b = bytes.fromhex(val.replace(':', '').replace(' ', ''))
            return ':'.join(f'{x:02x}' for x in b)
        except Exception:
            return val
    try:
        return ':'.join(f'{x:02x}' for x in bytes(val))
    except Exception:
        return str(val)


class SNMPCollector(BaseCollector):
    """SNMP-based collector for cross-vendor switches."""

    def can_handle(self, device) -> bool:
        method = (device.backup_method or 'auto').lower()
        vendor = (device.vendor or '').lower()
        # Handle if explicitly SNMP, or not Aruba, or no REST credentials
        if method in ('snmp', 'snmp_ssh'):
            return True
        if method == 'auto' and not device.backup_username:
            return True
        # Don't handle Aruba — AOSCXCollector does that
        if 'aruba' in vendor or method == 'aoscx':
            return False
        return bool(device.snmp_community)

    async def poll(self, device) -> Optional[Dict[str, Any]]:
        from backend.crypto import decrypt
        community = decrypt(device.snmp_community or '') or 'public'
        host      = device.ip_address

        logger.debug(f"SNMP polling {host}")

        # System info
        sys_data = await _snmp_get(host, community,
                                    OID_SYS_DESCR, OID_SYS_NAME, OID_SYS_UPTIME)
        hostname = str(sys_data.get(OID_SYS_NAME, device.hostname or ''))
        descr    = str(sys_data.get(OID_SYS_DESCR, ''))
        uptime   = int(sys_data.get(OID_SYS_UPTIME, 0))

        if not hostname and not descr:
            logger.warning(f"SNMP: no response from {host}")
            return None

        # Interfaces
        ifaces = await self._poll_interfaces(host, community)

        # LLDP neighbors
        neighbors = await self._poll_lldp(host, community)

        return make_poll_result(
            method           = 'snmp',
            hostname         = hostname.split('.')[0],
            platform         = self._detect_platform(descr),
            software_version = self._detect_version(descr),
            uptime_seconds   = uptime // 100,  # centiseconds to seconds
            interfaces       = ifaces,
            lldp_neighbors   = neighbors,
        )

    async def _poll_interfaces(self, host: str, community: str) -> List[dict]:
        """Fetch interface table via IF-MIB."""
        # Fetch all tables concurrently
        names, descrs, admins, opers, speeds, hc_speeds, macs, aliases, \
        in_oct, out_oct, in_err, out_err = await asyncio.gather(
            _snmp_walk(host, community, OID_IF_NAME),
            _snmp_walk(host, community, OID_IF_DESCR),
            _snmp_walk(host, community, OID_IF_ADMIN),
            _snmp_walk(host, community, OID_IF_OPER),
            _snmp_walk(host, community, OID_IF_SPEED),
            _snmp_walk(host, community, OID_IF_HC_SPEED),
            _snmp_walk(host, community, OID_IF_PHYS_ADDR),
            _snmp_walk(host, community, OID_IF_ALIAS),
            _snmp_walk(host, community, OID_IF_HC_IN),
            _snmp_walk(host, community, OID_IF_HC_OUT),
            _snmp_walk(host, community, OID_IF_IN_ERR),
            _snmp_walk(host, community, OID_IF_OUT_ERR),
        )

        ifaces = []
        all_indexes = set(admins.keys()) | set(names.keys())
        for idx in sorted(all_indexes, key=lambda x: int(x) if x.isdigit() else 0):
            name  = str(names.get(idx, descrs.get(idx, f'if{idx}'))).strip()
            alias = str(aliases.get(idx, '')).strip()
            admin = int(admins.get(idx, 2))  # 1=up 2=down
            oper  = int(opers.get(idx, 2))
            # Speed: prefer ifHighSpeed (Mbps) over ifSpeed (bps)
            speed_mbps = int(hc_speeds.get(idx, 0))
            if not speed_mbps:
                speed_bps = int(speeds.get(idx, 0))
                speed_mbps = speed_bps // 1_000_000

            mac = _mac_hex(macs.get(idx, ''))

            ifaces.append(make_interface(
                name        = name,
                description = alias,
                admin_state = 'up' if admin == 1 else 'down',
                link_state  = 'up' if oper  == 1 else 'down',
                speed_mbps  = speed_mbps,
                mac_address = mac,
                rx_bytes    = int(in_oct.get(idx, 0)),
                tx_bytes    = int(out_oct.get(idx, 0)),
                rx_errors   = int(in_err.get(idx, 0)),
                tx_errors   = int(out_err.get(idx, 0)),
            ))
        return ifaces

    async def _poll_lldp(self, host: str, community: str) -> List[dict]:
        """Fetch LLDP neighbor table via LLDP-MIB."""
        chassis_ids, port_ids, port_descs, sys_names = await asyncio.gather(
            _snmp_walk(host, community, OID_LLDP_REM_CHASSIS_ID),
            _snmp_walk(host, community, OID_LLDP_REM_PORT_ID),
            _snmp_walk(host, community, OID_LLDP_REM_PORT_DESC),
            _snmp_walk(host, community, OID_LLDP_REM_SYS_NAME),
        )
        local_ports = await _snmp_walk(host, community, OID_LLDP_LOC_PORT_ID)

        neighbors = []
        for key in chassis_ids:
            # LLDP index is timeMark.localPortNum.remoteIndex
            parts = key.split('.')
            if len(parts) >= 2:
                local_port_num = parts[1] if len(parts) >= 2 else ''
                local_port = str(local_ports.get(local_port_num, local_port_num))
            else:
                local_port = key

            neighbors.append(make_lldp_neighbor(
                local_port  = local_port,
                chassis_id  = _mac_hex(chassis_ids.get(key, '')),
                port_id     = str(port_ids.get(key, '')),
                port_desc   = str(port_descs.get(key, '')),
                system_name = str(sys_names.get(key, '')),
            ))
        return neighbors

    def _detect_platform(self, descr: str) -> str:
        descr = descr.lower()
        for keyword in ['catalyst', 'nexus', 'asr', 'isr', 'c9', 'ws-c']:
            if keyword in descr:
                return 'Cisco'
        for keyword in ['junos', 'ex', 'qfx', 'srx']:
            if keyword in descr:
                return 'Juniper'
        if 'procurve' in descr or 'aruba' in descr:
            return 'Aruba/HP'
        return descr.split('\n')[0][:50]

    def _detect_version(self, descr: str) -> str:
        import re
        m = re.search(r'Version\s+([\d\.]+)', descr, re.IGNORECASE)
        return m.group(1) if m else ''


# ── Singleton for use in collector manager ────────────────────────────────────
snmp_collector = SNMPCollector()
