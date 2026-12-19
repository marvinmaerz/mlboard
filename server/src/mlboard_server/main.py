"""App factory and CLI entry point (M0 scaffold: health check only)."""

import os

from fastapi import APIRouter, FastAPI
from fastapi.routing import APIRoute

from mlboard_server import __version__


def _operation_id(route: APIRoute) -> str:
    # OpenAPI operationId = route function name, so orval generates e.g. `useListRuns`
    # instead of `useListRunsApiV1RunsGet`. Route function names must be unique.
    return route.name


def create_app() -> FastAPI:
    app = FastAPI(
        title="mlboard",
        version=__version__,
        generate_unique_id_function=_operation_id,
    )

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
