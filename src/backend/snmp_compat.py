# backend/snmp_compat.py
"""
SNMP compatibility wrapper.
Handles pysnmp v6.x and v7.x import differences.
"""
import asyncio
import logging
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)

# Try to find working pysnmp imports
_PYSNMP_OK = False
_getCmd = None
_bulkCmd = None
_SnmpEngine = None
_CommunityData = None
_UdpTransportTarget = None
_ContextData = None
_ObjectType = None
_ObjectIdentity = None

def _try_import():
    global _PYSNMP_OK, _getCmd, _bulkCmd, _SnmpEngine
    global _CommunityData, _UdpTransportTarget, _ContextData
    global _ObjectType, _ObjectIdentity

    # Try v6 path first
    for mod_path in [
        'pysnmp.hlapi.asyncio',
        'pysnmp.hlapi.v3arch.asyncio',
        'pysnmp.hlapi',
    ]:
        try:
            import importlib
            mod = importlib.import_module(mod_path)
            if hasattr(mod, 'getCmd') and hasattr(mod, 'SnmpEngine'):
                _getCmd            = mod.getCmd
                _bulkCmd           = getattr(mod, 'bulkCmd', mod.getCmd)
                _SnmpEngine        = mod.SnmpEngine
                _CommunityData     = mod.CommunityData
                _UdpTransportTarget= mod.UdpTransportTarget
                _ContextData       = mod.ContextData
                _ObjectType        = mod.ObjectType
                _ObjectIdentity    = mod.ObjectIdentity
                _PYSNMP_OK         = True
                logger.info(f"pysnmp loaded from {mod_path}")
                return True
        except Exception as e:
            logger.debug(f"pysnmp import failed from {mod_path}: {e}")
            continue

    # Try nextCmd-based v7 API
    try:
        from pysnmp.hlapi.v3arch.asyncio import (
            get_cmd, bulk_cmd, SnmpEngine, CommunityData,
            UdpTransportTarget, ContextData, ObjectType, ObjectIdentity
        )
        _getCmd            = get_cmd
        _bulkCmd           = bulk_cmd
        _SnmpEngine        = SnmpEngine
        _CommunityData     = CommunityData
        _UdpTransportTarget= UdpTransportTarget
        _ContextData       = ContextData
        _ObjectType        = ObjectType
        _ObjectIdentity    = ObjectIdentity
        _PYSNMP_OK         = True
        logger.info("pysnmp loaded via snake_case v7 API")
        return True
    except Exception as e:
        logger.debug(f"pysnmp v7 snake_case failed: {e}")

    logger.warning("pysnmp not available - SNMP polling disabled")
    return False

_try_import()


async def snmp_get(host: str, community: str, *oids: str,
                   port: int = 161, timeout: int = 5) -> Dict[str, Any]:
    """GET one or more OIDs. Returns {oid_str: value}."""
    if not _PYSNMP_OK:
        return {}
    try:
        engine = _SnmpEngine()
        objects = [_ObjectType(_ObjectIdentity(oid)) for oid in oids]
        err_ind, err_stat, err_idx, var_binds = await _getCmd(
            engine,
            _CommunityData(community, mpModel=1),
            _UdpTransportTarget((host, port), timeout=timeout, retries=1),
            _ContextData(),
            *objects,
        )
        if err_ind or err_stat:
            return {}
        return {str(vb[0]): str(vb[1]) for vb in var_binds}
    except Exception as e:
        logger.debug(f"snmp_get {host} failed: {e}")
        return {}


async def snmp_walk(host: str, community: str, oid: str,
                    port: int = 161, timeout: int = 10) -> Dict[int, Any]:
    """Walk an OID subtree. Returns {last_index: value}."""
    if not _PYSNMP_OK or not _bulkCmd:
        return {}
    results = {}
    try:
        engine = _SnmpEngine()
        async def do_walk():
            async for err_ind, err_stat, err_idx, var_binds in _bulkCmd(
                engine,
                _CommunityData(community, mpModel=1),
                _UdpTransportTarget((host, port), timeout=timeout, retries=1),
                _ContextData(),
                0, 25,
                _ObjectType(_ObjectIdentity(oid)),
            ):
                if err_ind:
                    break
                for var_bind in var_binds:
                    vb_oid = str(var_bind[0])
                    if not vb_oid.startswith(oid):
                        return
                    idx = int(vb_oid.split('.')[-1])
                    results[idx] = str(var_bind[1])
        await asyncio.wait_for(do_walk(), timeout=timeout+5)
    except Exception as e:
        logger.debug(f"snmp_walk {host} {oid} failed: {e}")
    return results


def is_available() -> bool:
    return _PYSNMP_OK
