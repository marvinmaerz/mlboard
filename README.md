# mlboard

A small, self-hosted dashboard for live training metrics. A zero-dependency
Python client sends per-epoch metrics to a FastAPI + SQLite backend; a React
dashboard plots them. See [PLAN.md](PLAN.md) for the design and milestones.

## Layout

| Path | What |
|---|---|
| `client/` | `mlboard`, the Python client (Python ≥ 3.10, no dependencies) |
| `server/` | `mlboard-server`, FastAPI + SQLModel + SQLite (Python ≥ 3.12) |
| `web/` | Dashboard: React + TypeScript + Vite, shadcn/ui, Recharts, TanStack Query, Zustand, orval |

## Prerequisites

- [uv](https://docs.astral.sh/uv/) (installs Python 3.12 for you)
- Node.js ≥ 22 and npm

## Development

```powershell
uv sync                                  # Python workspace (client + server) into .venv
uv run mlboard-server                    # API on http://127.0.0.1:8000
cd web; npm install; npm run dev         # dashboard on http://localhost:5173, proxies /api -> :8000
```

Checks:

```powershell
uv run pytest                            # client + server tests
uv run ruff check .; uv run ruff format --check .
cd web; npm test; npm run lint; npm run build
```

After changing the API, run `npm run gen:api` in `web/`: it exports
`web/openapi.json` from the server and regenerates the orval client in
`web/src/api/generated/` (fetch functions + TanStack Query hooks). Commit both.

`npm run build` in `web/` writes the dashboard into
`server/src/mlboard_server/static/`, which the server wheel ships.

**PyCharm:** open the repo root and select the uv interpreter at `.venv`.
