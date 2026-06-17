# backend/collectors/aoscx_collector.py
"""
Aruba AOS-CX REST API Collector — clean implementation.

Handles firmware variations gracefully:
- /system returns dict (all firmware)
- /vlans returns dict {id: info} or list [{id, ...}] depending on firmware
- Fans/PSUs in /system attrs, /system/subsystems, or /system/subsystems/management
- All responses type-checked before any .get() calls
"""

import asyncio
import json
import logging
import ssl
import urllib.request
import urllib.error
import urllib.parse
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)

API_VER = "v10.09"


def _safe_dict(v: Any) -> dict:
    """Coerce any response value to a dict."""
    if isinstance(v, dict):
        return v
    if isinstance(v, str):
        try:
            parsed = json.loads(v)
            return parsed if isinstance(parsed, dict) else {}
        except Exception:
            return {}
    return {}


def _safe_list(v: Any) -> list:
    """Coerce any response value to a list."""
    if isinstance(v, list):
        return v
    if isinstance(v, dict):
        return list(v.values())
    return []


class AOSCXSession:
    """HTTPS session to an AOS-CX switch REST API."""

    def __init__(self, host: str, username: str, password: str, port: int = 443):
        self.host     = host
        self.username = username
        self.password = password
        self.port     = port
        self._cookie  = None
        self._api_ver = API_VER
        self._ctx     = self._make_ssl_ctx()
        self._logged_in = False

    def _make_ssl_ctx(self) -> ssl.SSLContext:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        ctx.check_hostname = False
        ctx.verify_mode    = ssl.CERT_NONE
        return ctx

    def _url(self, path: str) -> str:
        return f"https://{self.host}:{self.port}/rest/{self._api_ver}{path}"

    def _do_request(self, method: str, path: str,
                    data=None, form: bool = False) -> Tuple[int, Any]:
        """Synchronous HTTP — run via executor."""
        url     = self._url(path)
        headers = {"Accept": "application/json"}
        if self._cookie:
            headers["Cookie"] = self._cookie

        body = None
        if data is not None:
            if form:
                body = urllib.parse.urlencode(data).encode("utf-8")
                headers["Content-Type"] = "application/x-www-form-urlencoded"
            else:
                body = json.dumps(data).encode("utf-8")
                headers["Content-Type"] = "application/json"

        req = urllib.request.Request(url, data=body, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, context=self._ctx, timeout=5) as resp:
                cookie = resp.headers.get("Set-Cookie")
                if cookie:
                    self._cookie = cookie.split(";")[0]
                content = resp.read()
                if not content:
                    return resp.status, {}
                try:
                    return resp.status, json.loads(content)
                except json.JSONDecodeError:
                    return resp.status, content.decode("utf-8", errors="replace")
        except urllib.error.HTTPError as e:
            return e.code, {}
        except Exception as e:
            logger.debug(f"AOS-CX request failed {method} {path}: {e}")
            return 0, {}

    async def _req(self, method: str, path: str,
                   data=None, form: bool = False) -> Tuple[int, Any]:
        loop = asyncio.get_event_loop()
        return await loop.run_in_executor(
            None, self._do_request, method, path, data, form)

    async def get(self, path: str) -> Tuple[int, Any]:
        return await self._req("GET", path)

    async def login(self) -> bool:
        """Try API versions from newest to oldest."""
        for ver in ["v10.09", "v10.08", "v10.07", "v10.04"]:
            self._api_ver = ver
            status, _ = await self._req(
                "POST", "/login",
                data={"username": self.username, "password": self.password},
                form=True
            )
            if status in (200, 204):
                self._logged_in = True
                logger.info(f"AOS-CX login OK {self.host} api={ver}")
                await self._discover_paths()
                return True
            if status == 404:
                continue  # version not supported, try older
            # 401/403 = wrong credentials, stop trying
            logger.warning(f"AOS-CX login failed {self.host} status={status} api={ver}")
            break
        self._logged_in = False
        return False

    async def _discover_paths(self):
        """Discover API paths — cached per host so probing only happens once."""
        import json, os
        from pathlib import Path as _Path

        cache_dir  = _Path(os.environ.get("PROGRAMDATA", "C:/ProgramData")) / "NetWatch Pro" / "path_cache"
        cache_file = cache_dir / f"{self.host.replace(chr(46), chr(95))}.json"

        # Try loading from cache first
        if cache_file.exists():
            try:
                self._paths = json.loads(cache_file.read_text())
                logger.info(f"Loaded cached paths for {self.host}")
                return
            except Exception:
                pass

        logger.info(f"Probing API paths for {self.host} (first time)")

        # Default paths
        self._paths = {
            "interfaces": "/system/interfaces?depth=2",
            "vlans":      "/system/vlans?depth=2",
            "subsystems": "/system/subsystems?depth=2",
        }

        # Probe interfaces path — must have depth=2 for full data
        # Prefer depth=2 paths, only fall back to depth=1 if depth=2 returns nothing
        for path in [
            "/system/interfaces?depth=2",
            "/interfaces?depth=2",
            "/system/interfaces?depth=1",
            "/ports?depth=1",
        ]:
            s, d = await self.get(path)
            if s == 200 and isinstance(d, dict) and len(d) > 2:
                # Check that values are dicts (full depth), not just strings (shallow)
                sample = next(iter(d.values()), None)
                if isinstance(sample, dict) and len(sample) > 3:
                    self._paths["interfaces"] = path
                    logger.info(f"  interfaces -> {path} ({len(d)} ports)")
                    break
            logger.debug(f"  interfaces {path} -> s={s} len={len(d) if isinstance(d,dict) else 0}")

        # Probe vlans path
        for path in [
            "/system/vlans?depth=2",
            "/system/vlans?depth=1",
            "/vlans?depth=2",
            "/vlans?depth=1",
        ]:
            s, d = await self.get(path)
            if s == 200 and isinstance(d, dict) and len(d) > 0:
                self._paths["vlans"] = path
                logger.debug(f"  vlans -> {path}")
                break

        # Probe subsystems path
        for path in [
            "/system/subsystems?depth=2",
            "/system/subsystems?depth=1",
        ]:
            s, d = await self.get(path)
            if s == 200:
                self._paths["subsystems"] = path
                logger.debug(f"  subsystems -> {path}")
                break

        # Cache the results
        try:
            cache_dir.mkdir(parents=True, exist_ok=True)
            cache_file.write_text(json.dumps(self._paths, indent=2))
            logger.info(f"Cached paths for {self.host}: {self._paths}")
        except Exception as e:
            logger.warning(f"Could not cache paths: {e}")


    async def logout(self):
        if self._logged_in:
            try:
                await self._req("POST", "/logout", form=True)
            except Exception:
                pass

    async def __aenter__(self):
        await self.login()
        return self

    async def __aexit__(self, *_):
        await self.logout()


async def poll_switch(session: 'AOSCXSession') -> Dict[str, Any]:
    """
    Pull all useful data from an AOS-CX switch.
    Uses session._paths for firmware-discovered endpoints.
    """
    from datetime import datetime, timezone

    results: Dict[str, Any] = {
        "method":         "aoscx",
        "polled_at":      datetime.now(timezone.utc).isoformat(),
        "interfaces":     [],
        "port_summary":   {"up": 0, "down": 0, "total": 0, "errors": 0},
        "vlans":          [],
        "lldp_neighbors": [],
        "fans":           [],
        "power_supplies": [],
        "temperatures":   [],
        "events":         [],
    }

    # Use firmware-discovered paths (set during login via _discover_paths)
    iface_path = session._paths.get("interfaces", "/system/interfaces?depth=2")
    vlan_path  = session._paths.get("vlans",      "/system/vlans?depth=1")
    sub_path   = session._paths.get("hw",         "/system/subsystems?depth=2")

    # Try multiple event log paths
    log_paths = ["/logs/event?count=50", "/logs/event", "/system/logs?count=50"]

    (
        (sys_s,  sys_r),
        (if_s,   if_r),
        (vl_s,   vl_r),
        (lldp_s, lldp_r),
        (sub_s,  sub_r),
        (stat_s, stat_r),
    ) = await asyncio.gather(
        session.get("/system"),
        session.get(iface_path),
        session.get(vlan_path),
        session.get("/system/interfaces/*/lldp_neighbors?depth=2"),
        session.get(sub_path),
        session.get("/system/interfaces?attributes=statistics&depth=2"),
        return_exceptions=False,
    )


    # Build stats lookup {port_name: stats_dict}
    # AOS-CX returns flat stats keys like ethernet_stats_bytes
    from urllib.parse import unquote
    stats_map: Dict[str, Any] = {}
    if stat_s == 200 and isinstance(stat_r, dict):
        for port_key, port_val in stat_r.items():
            if isinstance(port_val, dict):
                st = port_val.get("statistics") or {}
                name_decoded = unquote(port_key)
                stats_map[name_decoded] = st
    logger.debug(f"Stats map: {len(stats_map)} ports")

    # Retry once if interface list empty — 8300/VSX needs a moment after login
    if if_s == 200 and isinstance(if_r, dict) and len(if_r) == 0:
        logger.info(f"Empty interface list from {session.host} — retrying in 3s")
        await asyncio.sleep(3)
        if_s, if_r = await session.get(iface_path)
        if if_s == 200 and len(if_r) > 0:
            stat_s, stat_r = await session.get("/system/interfaces?attributes=statistics&depth=2")

    # Log what each endpoint returned for debugging
    logger.info(f"AOS-CX poll {session.host}: "
                f"sys={sys_s} if={if_s}({iface_path}) "
                f"vl={vl_s}({vlan_path}) "
                f"sub={sub_s}({sub_path}) "
                f"counts: if={len(if_r) if isinstance(if_r,(dict,list)) else type(if_r).__name__} "
                f"vl={len(vl_r) if isinstance(vl_r,(dict,list)) else type(vl_r).__name__} "
                f"sub={len(sub_r) if isinstance(sub_r,(dict,list)) else type(sub_r).__name__}")

    # Try event logs with fallback paths
    log_r = []
    for lp in log_paths:
        ls, ld = await session.get(lp)
        if ls == 200:
            log_r = ld if isinstance(ld, list) else list(ld.values()) if isinstance(ld, dict) else []
            break

    sys_d = _safe_dict(sys_r) if sys_s == 200 else {}
    if_d  = _safe_dict(if_r)  if if_s  == 200 else {}
    sub_d = _safe_dict(sub_r) if sub_s == 200 else {}

    # VLANs: can be dict {id: info} or list
    vlan_items: List[tuple] = []
    if vl_s == 200 and vl_r:
        if isinstance(vl_r, dict):
            vlan_items = [(k, v) for k, v in vl_r.items() if isinstance(v, dict)]
        elif isinstance(vl_r, list):
            vlan_items = [(str(v.get("id", i)), v) for i, v in enumerate(vl_r) if isinstance(v, dict)]

    # ── System info ───────────────────────────────────────────────────────────
    if sys_d:
        results["system"] = {
            "hostname":         sys_d.get("hostname", ""),
            "platform":         sys_d.get("platform_name", ""),
            "software_version": sys_d.get("software_version", ""),
            "base_mac":         sys_d.get("base_mac_address", ""),
            "uptime_seconds":   sys_d.get("uptime", 0) or 0,
        }

    # ── Interfaces ────────────────────────────────────────────────────────────
    def _natural_sort_key(name: str):
        """Sort 1/1/1, 1/1/10, 1/1/2 correctly as numeric."""
        import re as _re
        parts = _re.split(r'[/,]', name)
        # Return tuples of (is_str, value) so str/int never compared directly
        result = []
        for p in parts:
            try:    result.append((0, int(p)))
            except: result.append((1, p))
        return result

    interfaces = []
    # if_d must be a dict of {name: data} - re-check after _safe_dict
    if not isinstance(if_d, dict):
        if_d = {}
    for if_name, if_data in if_d.items():
        if not isinstance(if_data, dict):
            continue
        if not isinstance(if_name, str):
            continue  # skip numeric keys from list conversion

        # Speed: link_speed is in bps, may also be in max_speed or speed
        speed_bps = (if_data.get("link_speed") or
                     if_data.get("max_speed") or
                     if_data.get("speed") or 0)
        try:
            speed_mbps = int(speed_bps) // 1_000_000 if speed_bps else 0
        except (TypeError, ValueError):
            speed_mbps = 0

        # Get stats from dedicated stats fetch
        # if_name may be URL-encoded (1%2F1%2F1) — decode for lookup
        from urllib.parse import unquote as _unquote
        _iname = _unquote(if_name)
        st = stats_map.get(_iname, stats_map.get(if_name, if_data.get("statistics") or {}))


        ip4 = if_data.get("ip4_address") or ""
        if isinstance(ip4, list):
            ip4 = ip4[0] if ip4 else ""

        # VLAN info — handle both dict refs and direct values
        vlan_mode   = if_data.get("vlan_mode", "")
        access_vlan = None
        trunk_vlans: List[int] = []

        vlan_tag = if_data.get("vlan_tag") or {}
        if isinstance(vlan_tag, dict) and vlan_tag:
            # Key is VLAN ID as string
            try:
                access_vlan = int(list(vlan_tag.keys())[0])
            except (ValueError, IndexError):
                pass
        elif isinstance(vlan_tag, int):
            access_vlan = vlan_tag

        vlan_trunks = if_data.get("vlan_trunks") or {}
        if isinstance(vlan_trunks, dict):
            trunk_vlans = sorted([int(k) for k in vlan_trunks.keys()
                                   if str(k).isdigit()])[:30]
        elif isinstance(vlan_trunks, list):
            trunk_vlans = sorted([int(v) for v in vlan_trunks
                                   if str(v).isdigit()])[:30]

        # Admin/link state
        # On AOS-CX, admin_state="down" for BOTH unplugged AND shut ports
        # Use forwarding_state.enablement to distinguish:
        #   enablement=true  → port is admin-enabled (just no link)
        #   enablement=false → port is admin-shutdown
        fwd            = if_data.get("forwarding_state") or {}
        enabled        = fwd.get("enablement", True)  # default True = enabled
        admin_state    = "up" if enabled else "down"
        link_state     = (if_data.get("link_state") or "down").lower()

        # Store bond_status and lacp_status for LAG post-processing
        _bond_status  = if_data.get("bond_status") or {}
        _lacp_status  = if_data.get("lacp_status") or {}
        _actor_key    = _lacp_status.get("actor_key", "")

        interfaces.append({
            "name":        if_name,
            "description": (if_data.get("description") or "").strip(),
            "type":        if_data.get("type", ""),
            "admin_state": admin_state,
            "link_state":  link_state,
            "speed_mbps":  speed_mbps,
            "duplex":      if_data.get("duplex", ""),
            "mac_address": if_data.get("hw_addr", ""),
            "ip4_address": ip4,
            "vlan_mode":   vlan_mode,
            "access_vlan": access_vlan,
            "trunk_vlans": trunk_vlans,
            "mtu":         int(if_data.get("mtu") or 1500),
            "rx_bytes":    int(st.get("rx_bytes",   0) or st.get("if_hc_in_bytes",  0) or 0),
            "rx_packets":  int(st.get("rx_packets", 0) or st.get("dot1d_tp_port_in_frames", 0) or 0),
            "rx_errors":   int(st.get("if_in_errors", 0) or 0),
            "rx_drops":    int(st.get("fe_if_in_discard_packets", 0) or 0),
            "tx_bytes":    int(st.get("tx_bytes",   0) or st.get("if_hc_out_bytes", 0) or 0),
            "tx_packets":  int(st.get("tx_packets", 0) or st.get("ethernet_stats_tx_no_errors", 0) or 0),
            "tx_errors":   int(st.get("if_out_errors", 0) or 0),
            "tx_drops":    int(st.get("if_out_discards", 0) or 0),
        })

    # Sort naturally: 1/1/1, 1/1/2, ..., 1/1/10, 1/1/11 (not lexicographic)
    # Put non-physical (vlan, loopback) at the end
    def _iface_sort(i):
        name = i["name"].lower()
        is_physical = not any(x in name for x in
                              ["vlan", "loopback", "lo", "cpu", "mgmt", "oobm", "tunnel"])
        return (not is_physical, _natural_sort_key(i["name"]))

    results["interfaces"] = sorted(interfaces, key=_iface_sort)

    # Port summary — physical only
    physical = [i for i in interfaces
                if not any(x in i["name"].lower()
                           for x in ["vlan", "loopback", "lo", "cpu", "mgmt", "oobm"])]
    # Fix LAG state — physical member ports carry bond_status.state
    # Build map: actor_key -> up/down from physical ports with bond_status
    lag_key_up = set()
    for if_name2, if_data2 in if_d.items():
        if not isinstance(if_data2, dict):
            continue
        bond_st = if_data2.get("bond_status") or {}
        lacp_st = if_data2.get("lacp_status") or {}
        if isinstance(bond_st, dict) and bond_st.get("state") == "up":
            # Also verify LACP is collecting AND distributing (Col:1,Dist:1)
            actor_state = lacp_st.get("actor_state", "")
            collecting  = "Col:1" in actor_state
            distributing= "Dist:1" in actor_state
            # Accept if col+dist confirmed, or if no actor_state (older firmware)
            if collecting and distributing or (not actor_state):
                key = str(lacp_st.get("actor_key", ""))
                if key:
                    lag_key_up.add(key)
    # Apply to LAG interfaces
    for iface in interfaces:
        if iface.get("type") == "lag":
            lag_num = iface["name"].replace("lag", "")
            if lag_num in lag_key_up:
                iface["link_state"] = "up"
                logger.debug(f"LAG {iface["name"]} marked up via bond_status")

    up_count  = sum(1 for i in physical if i["link_state"] == "up")
    err_count = sum(1 for i in physical
                    if (i["rx_errors"] + i["tx_errors"]) > 0)
    results["port_summary"] = {
        "up":     up_count,
        "down":   len(physical) - up_count,
        "total":  len(physical),
        "errors": err_count,
    }

    # ── VLANs ─────────────────────────────────────────────────────────────────
    vlans = []
    for vlan_id, vlan_info in vlan_items:
        if not isinstance(vlan_info, dict):
            continue
        status = (vlan_info.get("oper_state") or
                  vlan_info.get("admin_state") or "up")
        try:
            vid = int(vlan_id)
        except (ValueError, TypeError):
            vid = vlan_id
        vlans.append({
            "id":          vid,
            "name":        vlan_info.get("name") or f"VLAN{vlan_id}",
            "status":      status,
            "admin_state": status,
            "type":        vlan_info.get("type", "static"),
        })
    results["vlans"] = sorted(vlans, key=lambda x: int(x["id"]) if str(x["id"]).isdigit() else 9999)

    # ── LLDP ──────────────────────────────────────────────────────────────────
    # Structure: {port_name: {chassis_key: {chassis_id, port_id, neighbor_info{...}}}}
    # neighbor_info contains: chassis_name, port_description, mgmt_ip_list, etc.
    neighbors = []
    if lldp_s == 200 and isinstance(lldp_r, dict):
        for port_name, port_nbrs in lldp_r.items():
            if not isinstance(port_nbrs, dict):
                continue
            for chassis_key, nbr in port_nbrs.items():
                if not isinstance(nbr, dict):
                    continue
                nbr_info    = nbr.get("neighbor_info") or {}
                chassis_id  = (nbr.get("chassis_id") or chassis_key.split(",")[0]).strip()
                system_name = (nbr_info.get("chassis_name") or
                               nbr_info.get("system_name") or "").strip()
                remote_port = (nbr_info.get("port_description") or
                               nbr.get("port_id") or "").strip()
                mgmt_ip     = (nbr_info.get("mgmt_ip_list") or "").strip()
                caps        = (nbr_info.get("chassis_capability_enabled") or
                               nbr_info.get("chassis_capability_available") or "").strip()
                port_id   = (nbr.get("port_id") or "").strip()
                port_desc = (nbr_info.get("port_description") or "").strip()
                neighbors.append({
                    "local_port":   port_name,
                    "chassis_id":   chassis_id,
                    "port_id":      port_id,
                    "port_desc":    port_desc,
                    "mgmt_ip":      mgmt_ip,
                    "system_name":  system_name or chassis_id,
                    "capabilities": caps,
                })
    results["lldp_neighbors"] = neighbors

    # ── Hardware — from subsystems (6200 stores hw here, not in /system) ─────
    def _parse_hw_from_subsystems(sub: dict) -> tuple:
        """Extract fans, PSUs, temps from /system/subsystems response."""
        fans_out, psus_out, temps_out = [], [], []
        if not isinstance(sub, dict):
            return [], [], []
        for sub_name, sub_info in sub.items():
            if not isinstance(sub_info, dict):
                continue
            # Fan trays: key like "fan_tray,1/1"
            if "fan_tray" in sub_name.lower():
                fan_data = sub_info.get("fans") or {}
                if not isinstance(fan_data, dict): fan_data = {}
                for fan_name, fan_info in fan_data.items():
                    if isinstance(fan_info, dict):
                        fans_out.append({
                            "name":   f"{sub_name}/{fan_name}",
                            "status": fan_info.get("status", "unknown"),
                            "rpm":    fan_info.get("rpm"),
                        })
            # Power supplies: key like "chassis,1"
            if "chassis" in sub_name.lower():
                psu_data = sub_info.get("power_supplies") or {}
                if not isinstance(psu_data, dict): psu_data = {}
                for psu_name, psu_info in psu_data.items():
                    if isinstance(psu_info, dict):
                        psus_out.append({
                            "name":    f"{sub_name}/{psu_name}",
                            "status":  psu_info.get("status", "unknown"),
                            "wattage": psu_info.get("maximum_wattage"),
                        })
                tmp_data = sub_info.get("temp_sensors") or sub_info.get("temperatures") or {}
                if not isinstance(tmp_data, dict): tmp_data = {}
                for tmp_name, tmp_info in tmp_data.items():
                    if isinstance(tmp_info, dict):
                        temps_out.append({
                            "name":        f"{sub_name}/{tmp_name}",
                            "status":      tmp_info.get("status", "normal"),
                            "temperature": tmp_info.get("temperature"),
                            "max":         tmp_info.get("max_temperature"),
                        })
        return fans_out, psus_out, temps_out

    # Try system attrs first, then subsystems
    fans  = _parse_fans_simple(sys_d)
    psus  = _parse_psus_simple(sys_d)
    temps = _parse_temps_simple(sys_d)

    if not fans:
        fans_data = session._paths.get("fans_data", {}) if hasattr(session, "_paths") else {}
        for sub_name, fan_dict in fans_data.items():
            if isinstance(fan_dict, dict):
                for fan_name, fan_info in fan_dict.items():
                    if isinstance(fan_info, dict):
                        fans.append({
                            "name":   f"{sub_name}/{fan_name}",
                            "status": fan_info.get("status", "unknown"),
                            "rpm":    fan_info.get("rpm"),
                        })
    if not fans and sub_d:
        fans, psus, temps = _parse_hw_from_subsystems(sub_d)

    results["fans"]           = fans
    results["power_supplies"] = psus
    results["temperatures"]   = temps

    # ── Events ────────────────────────────────────────────────────────────────
    events = []
    for entry in (log_r or [])[:50]:
        if not isinstance(entry, dict):
            continue
        events.append({
            "ts":       entry.get("timestamp") or entry.get("date") or "",
            "severity": entry.get("severity") or entry.get("level") or "info",
            "category": entry.get("category") or entry.get("facility") or "",
            "message":  entry.get("message") or entry.get("msg") or "",
        })
    results["events"] = events

    return results


def _parse_fans_simple(src: dict) -> List[dict]:
    raw = src.get("fans") or {}
    return [{"name": n, "status": i.get("status","unknown"), "rpm": i.get("rpm")}
            for n, i in raw.items() if isinstance(i, dict)]

def _parse_psus_simple(src: dict) -> List[dict]:
    raw = src.get("power_supplies") or {}
    return [{"name": n, "status": i.get("status","unknown"), "wattage": i.get("maximum_wattage")}
            for n, i in raw.items() if isinstance(i, dict)]

def _parse_temps_simple(src: dict) -> List[dict]:
    raw = src.get("temperatures") or {}
    return [{"name": n, "status": i.get("status","normal"),
             "temperature": i.get("temperature"), "max": i.get("max")}
            for n, i in raw.items() if isinstance(i, dict)]



class AOSCXCollector:
    """
    Background collector that caches poll results for AOS-CX switches.
    Used by main.py and extensions.py for the cached poll endpoint.
    """

    def __init__(self, db_session_factory, alert_engine=None, data_dir=None):
        self.db       = db_session_factory
        self._alert   = alert_engine
        self._cache: Dict[int, Any] = {}

    def get_cached(self, device_id: int) -> Optional[Dict]:
        return self._cache.get(device_id)

    def set_cached(self, device_id: int, data: Dict):
        self._cache[device_id] = data

    async def start(self, interval: int = 60):
        """Background polling loop — polls all AOS-CX devices every interval seconds."""
        self._running = True
        while self._running:
            try:
                await self._poll_all()
            except Exception as e:
                logger.warning(f"AOSCXCollector poll cycle error: {e}")
            await asyncio.sleep(interval)

    def stop(self):
        self._running = False

    async def _poll_all(self):
        """Poll all AOS-CX devices and update their status in DB."""
        from backend.database import Device
        from backend.crypto import decrypt
        from sqlalchemy import select
        from datetime import datetime
        async with self.db() as session:
            result = await session.execute(select(Device))
            devices = result.scalars().all()
        for device in devices:
            vendor = (device.vendor or "").lower()
            method = device.backup_method or "auto"
            has_creds = bool(device.backup_username and device.backup_password)
            is_aoscx  = (method == "aoscx" or
                         "aruba" in vendor or
                         (method == "auto" and has_creds))
            if not is_aoscx:
                continue
            username = decrypt(device.backup_username or "")
            password = decrypt(device.backup_password or "")
            if not username or not password:
                continue
            try:
                async with AOSCXSession(device.ip_address, username, password) as sess:
                    if sess._logged_in:
                        data = await poll_switch(sess)
                        self._cache[device.id] = data
                        # Update status and vendor in DB
                        async with self.db() as session:
                            dev = await session.get(Device, device.id)
                            if dev:
                                dev.status    = "up"
                                dev.last_seen = datetime.now(timezone.utc)
                                if not dev.vendor:
                                    dev.vendor = "Aruba"
                                sys_info = data.get("system", {})
                                if not dev.model and sys_info.get("platform"):
                                    dev.model = sys_info["platform"]
                                if sys_info.get("software_version"):
                                    dev.os_version = sys_info["software_version"]
                                if sys_info.get("uptime_seconds"):
                                    dev.uptime_secs = sys_info["uptime_seconds"]
                                await session.commit()
                        logger.debug(f"AOS-CX polled {device.hostname} OK")
                    else:
                        # Login failed - mark down
                        async with self.db() as session:
                            dev = await session.get(Device, device.id)
                            if dev:
                                dev.status = "down"
                                await session.commit()
            except Exception as e:
                logger.debug(f"AOSCXCollector poll {device.hostname}: {e}")

    async def poll_one(self, device_id: int) -> Optional[Dict]:
        """Poll a single device and cache the result."""
        from backend.database import Device
        from backend.crypto import decrypt
        async with self.db() as session:
            device = await session.get(Device, device_id)
        if not device:
            return None
        username = decrypt(device.backup_username or "")
        password = decrypt(device.backup_password or "")
        if not username or not password:
            return None
        try:
            async with AOSCXSession(device.ip_address, username, password) as sess:
                if not sess._logged_in:
                    return None
                data = await poll_switch(sess)
                self._cache[device_id] = data
                return data
        except Exception as e:
            logger.warning(f"AOSCXCollector.poll_one {device_id}: {e}")
            return None
