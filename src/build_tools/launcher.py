# build_tools/launcher.py
"""
NetWatch Pro launcher — minimal network management build.
Starts AOS-CX collector and FastAPI server.
"""
import asyncio
import logging
import os
import sys
import threading
from pathlib import Path

# ── Paths ─────────────────────────────────────────────────────────────────────
if getattr(sys, 'frozen', False):
    APP_DIR  = Path(sys.executable).parent
    BASE_DIR = APP_DIR / '_internal'
    if BASE_DIR not in sys.path:
        sys.path.insert(0, str(BASE_DIR))
else:
    APP_DIR  = Path(__file__).parent.parent
    BASE_DIR = APP_DIR

DATA_DIR = Path(os.environ.get('PROGRAMDATA', 'C:/ProgramData')) / 'NetWatch Pro'
DATA_DIR.mkdir(parents=True, exist_ok=True)


def _harden_data_dir():
    """Restrict the data folder to SYSTEM, Administrators, and the current user.

    By default Windows grants the local Users group read access to
    ProgramData subfolders, which would let any local account copy
    secret.key + netwatch.db and decrypt stored switch credentials.
    """
    if os.name != 'nt':
        return
    try:
        import subprocess, getpass
        user = getpass.getuser()
        result = subprocess.run(
            ['icacls', str(DATA_DIR), '/inheritance:r',
             '/grant:r',
             '*S-1-5-18:(OI)(CI)F',        # SYSTEM
             '*S-1-5-32-544:(OI)(CI)F',    # Administrators (SID — locale-independent)
             f'{user}:(OI)(CI)F'],         # account running NetWatch
            capture_output=True, text=True, timeout=15,
            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
        )
        if result.returncode == 0:
            logging.getLogger('netwatch.launcher').info('Data folder ACLs hardened (SYSTEM, Administrators, %s)', user)
        else:
            logging.getLogger('netwatch.launcher').warning('Could not harden data folder ACLs: %s', (result.stderr or result.stdout).strip())
    except Exception as e:
        logging.getLogger('netwatch.launcher').warning('ACL hardening skipped: %s', e)



# ── Logging ───────────────────────────────────────────────────────────────────
LOG_FILE = DATA_DIR / 'netwatch.log'
class _SuppressConnectionReset(logging.Filter):
    """Suppress WinError 10054 connection reset noise from asyncio transport."""
    def filter(self, record):
        msg = record.getMessage()
        if "ConnectionResetError" in msg or "WinError 10054" in msg:
            return False
        if "_call_connection_lost" in msg or "_ProactorBasePipeTransport" in msg:
            return False
        return True


logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s %(levelname)-8s %(name)-40s %(message)s',
    handlers=[
        logging.FileHandler(LOG_FILE, encoding='utf-8'),
        logging.StreamHandler(sys.stdout),
    ]
)
logger = logging.getLogger('netwatch.launcher')
# Suppress connection reset noise from asyncio
_suppress = _SuppressConnectionReset()
logging.getLogger('asyncio').addFilter(_suppress)
logger.info(f"Logging to {LOG_FILE}")
_harden_data_dir()
logger.info("NetWatch Pro starting")

PORT = 8000


def main():
    import tkinter as tk
    from tkinter import messagebox

    try:
        _run()
    except Exception as e:
        logger.exception("Fatal startup error")
        try:
            root = tk.Tk()
            root.withdraw()
            messagebox.showerror(
                "NetWatch Pro - Startup Error",
                f"NetWatch Pro failed to start:\n\n{e}\n\nCheck log: {LOG_FILE}"
            )
            root.destroy()
        except Exception:
            pass
        sys.exit(1)


def _run():
    from backend.database                         import AsyncSessionLocal, init_db
    from backend.network_lockdown                 import apply as apply_lockdown
    from backend.collectors.collector_manager     import CollectorManager
    from backend.api.server                       import create_app, mount_frontend
    from backend.api.extensions                   import create_extensions

    apply_lockdown()

    collector = CollectorManager(AsyncSessionLocal, data_dir=DATA_DIR)

    app = create_app()
    create_extensions(app, aoscx_collector=collector, db_factory=AsyncSessionLocal)

    dist = BASE_DIR / 'frontend_dist'
    if dist.is_dir():
        mount_frontend(app, str(dist))

    import uvicorn

    # Generate or load TLS certificate
    ssl_kwargs = {}
    try:
        from backend.ssl_cert import ensure_cert
        cert_file, key_file = ensure_cert()
        ssl_kwargs = {
            "ssl_certfile": str(cert_file),
            "ssl_keyfile":  str(key_file),
        }
        logger.info(f"HTTPS enabled on port {PORT}")
    except Exception as e:
        logger.warning(f"TLS cert unavailable ({e}) — falling back to HTTP")

    config = uvicorn.Config(
        app,
        host='127.0.0.1',
        port=PORT,
        log_level='warning',
        access_log=False,
        **ssl_kwargs,
    )
    server = uvicorn.Server(config)

    async def run_all():
        await init_db()

        @app.on_event("startup")
        async def startup():
            asyncio.create_task(collector.start(interval=60))
            proto = 'https' if ssl_kwargs else 'http'
            logger.info(f"Ready — {proto}://localhost:{PORT}")

        await server.serve()

    # System tray
    stop_event = threading.Event()
    tray_thread = threading.Thread(
        target=run_tray,
        args=(stop_event, server),
        daemon=True
    )
    tray_thread.start()

    asyncio.run(run_all())


def run_tray(stop_event, server):
    try:
        import pystray
        from PIL import Image
        import io, base64, os

        icon_path = APP_DIR / 'icon.ico'
        if icon_path.exists():
            img = Image.open(str(icon_path))
        else:
            img = Image.new('RGB', (64, 64), color=(30, 80, 160))

        def open_browser(icon, item):
            import webbrowser
            webbrowser.open(f'http://localhost:{PORT}')

        def quit_app(icon, item):
            icon.stop()
            stop_event.set()
            server.should_exit = True
            os._exit(0)

        menu = pystray.Menu(
            pystray.MenuItem('Open NetWatch Pro', open_browser, default=True),
            pystray.MenuItem('Quit', quit_app),
        )
        icon = pystray.Icon('NetWatch Pro', img, 'NetWatch Pro', menu)
        icon.run()
    except Exception as e:
        logger.warning(f"System tray unavailable: {e}")
        stop_event.wait()


if __name__ == '__main__':
    main()
