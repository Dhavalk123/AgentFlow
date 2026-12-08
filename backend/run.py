import sys
import uvicorn
from app.config.env import get_settings

if __name__ == "__main__":
    settings = get_settings()
    # Uvicorn ignores event loop policies on Windows (defaulting to ProactorEventLoop
    # when reload=False), which breaks Psycopg 3 async mode. Force SelectorEventLoop.
    loop_factory = "asyncio:SelectorEventLoop" if sys.platform == "win32" else "auto"
    uvicorn.run(
        "app.main:app",
        host="127.0.0.1",
        port=settings.port,
        reload=False,
        loop=loop_factory,
    )
