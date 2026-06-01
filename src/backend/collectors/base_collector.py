# backend/collectors/base_collector.py
"""
Abstract base collector — defines the standard data format
all collectors must return regardless of vendor/protocol.

Every collector (AOS-CX, SNMP, Cisco, etc.) produces the same
structure so the UI never needs to know which collector was used.
"""
from abc import ABC, abstractmethod
from typing import Any, Dict, List, Optional


# ── Standard data shapes ──────────────────────────────────────────────────────

def make_interface(
    name: str = "",
    description: str = "",
    if_type: str = "system",
    admin_state: str = "unknown",
    link_state: str = "unknown",
    speed_mbps: int = 0,
    duplex: str = "",
    mac_address: str = "",
    ip4_address: str = "",
    vlan_mode: Optional[str] = None,
    access_vlan: Optional[int] = None,
    trunk_vlans: Optional[List[int]] = None,
    mtu: int = 1500,
    rx_bytes: int = 0, rx_packets: int = 0,
    rx_errors: int = 0, rx_drops: int = 0,
    tx_bytes: int = 0, tx_packets: int = 0,
    tx_errors: int = 0, tx_drops: int = 0,
) -> dict:
    return {
        "name": name, "description": description, "type": if_type,
        "admin_state": admin_state, "link_state": link_state,
        "speed_mbps": speed_mbps, "duplex": duplex,
        "mac_address": mac_address, "ip4_address": ip4_address,
        "vlan_mode": vlan_mode, "access_vlan": access_vlan,
        "trunk_vlans": trunk_vlans or [],
        "mtu": mtu,
        "rx_bytes": rx_bytes, "rx_packets": rx_packets,
        "rx_errors": rx_errors, "rx_drops": rx_drops,
        "tx_bytes": tx_bytes, "tx_packets": tx_packets,
        "tx_errors": tx_errors, "tx_drops": tx_drops,
    }


def make_vlan(
    vlan_id: int = 0,
    name: str = "",
    status: str = "unknown",
    admin_state: str = "unknown",
    vlan_type: str = "static",
) -> dict:
    return {
        "id": vlan_id, "name": name,
        "status": status, "admin_state": admin_state,
        "type": vlan_type,
    }


def make_lldp_neighbor(
    local_port: str = "",
    chassis_id: str = "",
    port_id: str = "",
    port_desc: str = "",
    mgmt_ip: str = "",
    system_name: str = "",
    capabilities: str = "",
) -> dict:
    return {
        "local_port": local_port, "chassis_id": chassis_id,
        "port_id": port_id, "port_desc": port_desc,
        "mgmt_ip": mgmt_ip, "system_name": system_name,
        "capabilities": capabilities,
    }


def make_poll_result(
    method: str = "unknown",
    hostname: str = "",
    platform: str = "",
    software_version: str = "",
    uptime_seconds: int = 0,
    interfaces: Optional[List[dict]] = None,
    vlans: Optional[List[dict]] = None,
    lldp_neighbors: Optional[List[dict]] = None,
) -> dict:
    ifaces = interfaces or []
    up   = sum(1 for i in ifaces if i.get("link_state") == "up")
    down = sum(1 for i in ifaces if i.get("link_state") != "up")
    errors = sum(i.get("rx_errors", 0) + i.get("tx_errors", 0) for i in ifaces)
    return {
        "method":       method,
        "system": {
            "hostname":         hostname,
            "platform":         platform,
            "software_version": software_version,
            "uptime_seconds":   uptime_seconds,
        },
        "interfaces":     ifaces,
        "port_summary":   {"up": up, "down": down, "total": len(ifaces), "errors": errors},
        "vlans":          vlans or [],
        "lldp_neighbors": lldp_neighbors or [],
        "fans":           [],
        "power_supplies": [],
        "temperatures":   [],
        "cpu_usage":      None,
        "memory_total":   None,
        "memory_used":    None,
    }


# ── Abstract base ─────────────────────────────────────────────────────────────

class BaseCollector(ABC):
    """All collectors implement this interface."""

    @abstractmethod
    async def poll(self, device) -> Optional[Dict[str, Any]]:
        """Poll a device and return a standard poll result dict."""
        ...

    @abstractmethod
    def can_handle(self, device) -> bool:
        """Return True if this collector can handle the given device."""
        ...
