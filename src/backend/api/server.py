# backend/api/server.py
"""
Minimal FastAPI server — Network management focus.
Handles devices, credentials, and AOS-CX switch data.
"""
import logging
from datetime import datetime, timezone
from typing import Optional, List

from fastapi import FastAPI, Depends, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from backend.database import get_db, init_db, Device, Interface
from backend.crypto import encrypt, decrypt

logger = logging.getLogger(__name__)


# ── Pydantic models ────────────────────────────────────────────────────────────

class DeviceCreate(BaseModel):
    hostname:        str
    ip_address:      str
    device_type:     str = "switch"
    vendor:          str = ""
    model:           str = ""
    location:        str = ""
    description:     str = ""
    snmp_community:  str = ""
    snmp_version:    str = "2c"
    backup_method:   str = "auto"
    backup_username: Optional[str] = None
    backup_password: Optional[str] = None
    ssh_port:        int = 22


class DeviceUpdate(BaseModel):
    hostname:        Optional[str] = None
    ip_address:      Optional[str] = None
    device_type:     Optional[str] = None
    vendor:          Optional[str] = None
    model:           Optional[str] = None
    location:        Optional[str] = None
    description:     Optional[str] = None
    snmp_community:  Optional[str] = None
    snmp_version:    Optional[str] = None
    backup_method:   Optional[str] = None
    backup_username: Optional[str] = None
    backup_password: Optional[str] = None
    ssh_port:        Optional[int] = None


ENCRYPT_FIELDS = {"backup_username", "backup_password", "snmp_community"}
SENTINEL       = "has_password"

ALLOWED_UPDATE = {
    "hostname", "ip_address", "device_type", "vendor", "model",
    "location", "description", "snmp_community", "snmp_version",
    "backup_method", "backup_username", "backup_password", "ssh_port",
}


def _device_to_dict(d: Device) -> dict:
    return {
        "id":              d.id,
        "hostname":        d.hostname,
        "ip_address":      d.ip_address,
        "device_type":     d.device_type or "switch",
        "vendor":          d.vendor or "",
        "model":           d.model or "",
        "location":        d.location or "",
        "description":     getattr(d, "description", "") or "",
        "status":          d.status or "unknown",
        "last_seen":       d.last_seen.isoformat() if d.last_seen else None,
        "uptime_secs":     d.uptime_secs or 0,
        "os_version":      d.os_version or "",
        "snmp_community":  "has_password" if d.snmp_community else "",
        "snmp_version":    d.snmp_version or "2c",
        "backup_method":   d.backup_method or "auto",
        "backup_username": "has_password" if d.backup_username else "",
        "backup_password": "has_password" if d.backup_password else "",
        "ssh_port":        d.ssh_port or 22,
    }


# ── WebSocket manager ─────────────────────────────────────────────────────────

class WSManager:
    def __init__(self):
        self._clients: list[WebSocket] = []

    async def connect(self, ws: WebSocket):
        await ws.accept()
        self._clients.append(ws)

    def disconnect(self, ws: WebSocket):
        self._clients.discard(ws) if hasattr(self._clients, 'discard') else None
        if ws in self._clients:
            self._clients.remove(ws)

    async def broadcast(self, msg: dict):
        dead = []
        for ws in self._clients:
            try:
                await ws.send_json(msg)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)

ws_manager = WSManager()


# ── App factory ───────────────────────────────────────────────────────────────

def create_app(**collectors) -> FastAPI:
    app = FastAPI(title="NetWatch Pro", version="1.0.0")

    # ── Startup ───────────────────────────────────────────────────────────────
    # Initialize auth system
    from backend.auth import init_auth
    init_auth(app)

    @app.on_event("startup")
    async def startup():
        await init_db()

    # ── WebSocket ─────────────────────────────────────────────────────────────
    @app.websocket("/ws")
    async def websocket_endpoint(ws: WebSocket):
        # Require a valid JWT before accepting the connection
        from backend.auth import decode_token
        token = ws.query_params.get("token", "")
        if not token or not decode_token(token):
            await ws.close(code=4401)
            return
        await ws_manager.connect(ws)
        logger.info(f"WebSocket client connected. Total: {len(ws_manager._clients)}")
        try:
            while True:
                await ws.receive_text()
        except WebSocketDisconnect:
            ws_manager.disconnect(ws)
            logger.info(f"WebSocket client disconnected. Total: {len(ws_manager._clients)}")

    # ── Devices (all routes require authentication) ─────────────────────────
    from backend.auth import get_current_user as _require_auth
    _auth_dep = [Depends(_require_auth)]

    @app.get("/api/devices", dependencies=_auth_dep)
    async def list_devices(db: AsyncSession = Depends(get_db)):
        from sqlalchemy import select
        result = await db.execute(select(Device).order_by(Device.hostname))
        return [_device_to_dict(d) for d in result.scalars().all()]

    @app.get("/api/devices/{device_id}", dependencies=_auth_dep)
    async def get_device(device_id: int, db: AsyncSession = Depends(get_db)):
        dev = await db.get(Device, device_id)
        if not dev:
            raise HTTPException(404, "Device not found")
        return _device_to_dict(dev)

    @app.post("/api/devices", status_code=201)
    async def create_device(body: DeviceCreate, db: AsyncSession = Depends(get_db)):
        dev = Device(
            hostname    = body.hostname,
            ip_address  = body.ip_address,
            device_type = body.device_type,
            vendor      = body.vendor,
            model       = body.model,
            location    = body.location,
            description = body.description,
            snmp_version= body.snmp_version,
            backup_method=body.backup_method,
            ssh_port    = body.ssh_port,
            status      = "unknown",
        )
        if body.snmp_community:
            dev.snmp_community = encrypt(body.snmp_community)
        if body.backup_username:
            dev.backup_username = encrypt(body.backup_username)
        if body.backup_password:
            dev.backup_password = encrypt(body.backup_password)
        db.add(dev)
        await db.commit()
        await db.refresh(dev)
        return _device_to_dict(dev)

    @app.patch("/api/devices/{device_id}", dependencies=_auth_dep)
    async def update_device(device_id: int, body: dict, db: AsyncSession = Depends(get_db)):
        dev = await db.get(Device, device_id)
        if not dev:
            raise HTTPException(404, "Device not found")
        for key, value in body.items():
            if key not in ALLOWED_UPDATE:
                continue
            if value == SENTINEL or value is None:
                continue
            if key in ENCRYPT_FIELDS:
                if not value:
                    continue
                value = encrypt(value)
            setattr(dev, key, value)
        dev.updated_at = datetime.now(timezone.utc)
        await db.commit()
        return _device_to_dict(dev)

    @app.delete("/api/devices/{device_id}", status_code=204, dependencies=_auth_dep)
    async def delete_device(device_id: int, db: AsyncSession = Depends(get_db)):
        dev = await db.get(Device, device_id)
        if not dev:
            raise HTTPException(404, "Device not found")
        await db.delete(dev)
        await db.commit()

    # ── SNMP test ─────────────────────────────────────────────────────────────
    @app.post("/api/devices/test-snmp", dependencies=_auth_dep)
    async def test_snmp(body: dict):
        ip        = body.get("ip", "")
        community = body.get("community", "public")
        if not ip:
            return {"ok": False, "error": "No IP provided"}
        try:
            from backend.snmp_compat import snmp_get
            result = await snmp_get(ip, community,
                                    "1.3.6.1.2.1.1.1.0",   # sysDescr
                                    "1.3.6.1.2.1.1.5.0")   # sysName
            if not result or not isinstance(result, dict):
                return {"ok": False, "error": "No response"}
            sys_descr = next((v for k, v in result.items() if "1.1.0" in k), "")
            sys_name  = next((v for k, v in result.items() if "1.5.0" in k), "")
            return {"ok": True, "sys_descr": str(sys_descr), "sys_name": str(sys_name)}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    # ── AOS-CX probe ──────────────────────────────────────────────────────────
    @app.post("/api/aoscx-probe", dependencies=_auth_dep)
    async def aoscx_probe(body: dict):
        ip       = body.get("ip", "")
        username = body.get("username", "")
        password = body.get("password", "")
        if not all([ip, username, password]):
            return {"ok": False, "error": "Missing ip/username/password"}
        try:
            from backend.collectors.aoscx_collector import AOSCXSession
            session = AOSCXSession(ip, username, password)
            logged_in = await session.login()
            if not logged_in:
                return {"ok": False, "error": "Login failed"}
            s, d = await session.get("/system?attributes=hostname,platform_name,software_version")
            await session.logout()
            if s == 200 and isinstance(d, dict):
                return {
                    "ok":       True,
                    "hostname": d.get("hostname", ""),
                    "platform": d.get("platform_name", ""),
                    "version":  d.get("software_version", ""),
                }
            return {"ok": True, "hostname": "", "platform": "", "version": ""}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    # ── Frontend ──────────────────────────────────────────────────────────────
    return app


def mount_frontend(app: FastAPI, dist_path: str = "frontend_dist"):
    import os
    if os.path.isdir(dist_path):
        app.mount("/assets", StaticFiles(directory=f"{dist_path}/assets"), name="assets")

        @app.get("/{full_path:path}")
        async def serve_spa(full_path: str):
            return FileResponse(f"{dist_path}/index.html")