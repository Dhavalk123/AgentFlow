import uvicorn
from app.config.env import get_settings

if __name__ == "__main__":
    settings = get_settings()
    uvicorn.run("app.main:app", host="127.0.0.1", port=settings.port, reload=False)

