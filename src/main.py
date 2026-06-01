# main.py
"""Entry point for development (not used in packaged build)."""
import uvicorn
from backend.api.server import create_app, mount_frontend
from backend.api.extensions import create_extensions
from backend.collectors.collector_manager import CollectorManager
from backend.database import AsyncSessionLocal
import asyncio

async def main():
    collector = CollectorManager(AsyncSessionLocal)
    app       = create_app()
    create_extensions(app, aoscx_collector=collector, db_factory=AsyncSessionLocal)
    mount_frontend(app)

    async def start_collectors():
        asyncio.create_task(collector.start(interval=60))

    app.add_event_handler("startup", start_collectors)
    config = uvicorn.Config(app, host="127.0.0.1", port=8000, reload=False)
    server = uvicorn.Server(config)
    await server.serve()

if __name__ == "__main__":
    asyncio.run(main())
