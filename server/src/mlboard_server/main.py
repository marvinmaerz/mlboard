"""App factory and CLI entry point (M0 scaffold: health check only)."""

import os

from fastapi import APIRouter, FastAPI

from mlboard_server import __version__


def create_app() -> FastAPI:
    app = FastAPI(title="mlboard", version=__version__)

    api = APIRouter(prefix="/api/v1")

    @api.get("/healthz")
    def healthz() -> dict[str, bool]:
        return {"ok": True}

    app.include_router(api)
    return app


def run() -> None:
    import uvicorn

    host = os.environ.get("MLBOARD_HOST", "127.0.0.1")
    port = int(os.environ.get("MLBOARD_PORT", "8000"))
    uvicorn.run(create_app(), host=host, port=port, workers=1)


if __name__ == "__main__":
    run()
