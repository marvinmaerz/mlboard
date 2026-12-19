# mlboard — Implementation Plan

A small, self-hosted dashboard for live training metrics. A Python client inside
the training loop sends per-epoch metrics to a backend service; a read-only web
dashboard plots them. The dashboard knows nothing about the trainer — everything
it renders comes from self-describing metric data.

> `mlboard` is a working name.

---

## 1. Goals and non-goals

**Goals (v1)**
- Log scalar metrics per epoch from any training script with ~3 lines of code.
- See curves update live in the browser, compare runs, inspect configs.
- Resume a run from a checkpoint and keep a continuous x-axis (200 + 50 = 250 epochs).
- Start fully on `localhost`; later move the service to a private university
  cluster and reach it from anywhere (client → service, browser ↔ service).
- Protect ingestion with a token; protect the dashboard with a password once it
  leaves localhost.

**Non-goals (v1)**
- Run management in the UI (rename / delete / tag) — dashboard is read-only.
- Plot kinds other than line plots (histograms, images, confusion matrices).
- Multiple users, per-user permissions.
- Push updates (SSE / WebSockets), framework callbacks (Lightning, HF).

## 2. Scale assumptions

1–2 concurrent runs, 50–300 epochs per run, per-epoch metrics only
(≈ 20 metrics × 300 points × 2 runs ≈ 12k rows at peak). Consequences:
SQLite is plenty, no downsampling, polling is fast enough, Recharts is fast enough.

## 3. Key decisions

| Topic | Decision | Reason |
|---|---|---|
| Topology | Client → Backend ← Dashboard. No direct client → browser path. | Browser can't accept inbound requests; backend is the single source of truth and keeps history. |
| Live updates | Dashboard **polls** every 5 s with an incremental cursor. | One data point per epoch; removes pub/sub and reconnect logic. SSE possible later without schema changes. |
| Backend | Python 3.12+, **FastAPI** + **SQLModel** (SQLAlchemy) + **SQLite** (WAL). | Pydantic validation, auto OpenAPI → TS types, one process + one file to deploy. |
| Frontend | **React + TypeScript + Vite**, **shadcn/ui**, **Recharts**, **TanStack Query**, **Zustand**. | Same stack as Scatool; reuse knowledge/components. |
| Client | Python ≥ 3.10, **zero runtime dependencies** (stdlib `urllib`, `threading`, `json`). | Never conflicts with pinned training environments. |
| Client API | Explicit **run object** as the core; optional global facade (`mlboard.log`) on top. | Explicit, testable, safe with Windows *spawn* multiprocessing; facade gives convenience later. |
| Presentation | Declared **once** via `define_metric`, not per data point. Library-neutral style vocabulary. | Avoids repetition/conflicts and keeps trainer decoupled from the chart library. |
| Idempotency | Points keyed by `(metric_id, step)`, **upsert**. | Retries are harmless; resume overwrites cleanly. |
| Resume | `init(run_id=..., resume=True)`; client steps are **relative**, offset by the server-computed start step. | Trainer only knows "train 50 more epochs"; dashboard shows the continuous 200..249. |
| Auth | Bearer **ingest token** (always on). Optional **UI password** → signed session cookie (required off-localhost). | Bots can't write; browser never holds the ingest token. |
| Packaging | Server is a pip-installable package with the built frontend bundled inside. Docker/Apptainer optional. | Clusters often have no Docker; `pip install` + one command works everywhere. |
| Tooling | **uv** workspace for Python, **npm** for the web app, ruff, pytest, vitest. | PyCharm supports uv interpreters natively. |

## 4. Architecture

```
 Trainer process (any machine)        mlboard-server (one host)                  Browser
┌───────────────────────────┐ HTTPS  ┌──────────────────────────────────┐  GET   ┌──────────────────┐
│ train.py                  │ POST   │ /api/v1 ingest (Bearer token)    │ (poll) │ React SPA        │
│  └ mlboard.Run            │ ─────► │        │                         │ ◄───── │ served by server │
│     ├ sender thread+queue │        │        ▼                         │        │ at "/"           │
│     └ heartbeat thread    │        │ SQLite (local disk, WAL)         │        └──────────────────┘
└───────────────────────────┘        │        ▲                         │
                                     │ /api/v1 read (session cookie)    │
                                     │ static files + SPA fallback      │
                                     └──────────────────────────────────┘
```

## 5. Repository layout

```
mlboard/
├─ pyproject.toml                 # uv workspace root (members: client, server), ruff config
├─ client/
│  ├─ pyproject.toml              # package "mlboard", no dependencies
│  ├─ src/mlboard/
│  │  ├─ __init__.py              # init(), Run, NullRun, (later) global facade
│  │  ├─ run.py                   # Run object: log, define_metric, finish, context manager
│  │  ├─ transport.py             # HTTP via urllib, retries/backoff
│  │  ├─ sender.py                # background sender thread + queue, heartbeat thread
│  │  ├─ config.py                # arg > env > default resolution
│  │  ├─ types.py                 # dataclasses mirroring the wire format
│  │  └─ cli.py                   # (M5) `mlboard sync <file.jsonl>`
│  └─ tests/
├─ server/
│  ├─ pyproject.toml              # package "mlboard-server", script entry point
│  ├─ src/mlboard_server/
│  │  ├─ main.py                  # app factory, routers, static mount, CLI entry
│  │  ├─ settings.py              # pydantic-settings (env vars, see §8)
│  │  ├─ db.py                    # engine, session, WAL pragma, create_all
│  │  ├─ models.py                # SQLModel tables
│  │  ├─ schemas.py               # request/response models (the API contract)
│  │  ├─ auth.py                  # require_ingest, require_ui, login/logout
│  │  ├─ limits.py                # body-size middleware, validators
│  │  ├─ routers/ingest.py        # write endpoints
│  │  ├─ routers/read.py          # read endpoints
│  │  ├─ routers/auth.py
│  │  ├─ services/                # run/metric/point logic (upsert, resume, summary)
│  │  ├─ export_openapi.py        # dumps openapi.json without running the server
│  │  └─ static/                  # built frontend (copied in by build script, git-ignored)
│  └─ tests/
├─ web/
│  ├─ package.json, vite.config.ts, components.json (shadcn)
│  ├─ openapi.json                # generated from server
│  └─ src/
│     ├─ api/schema.d.ts          # generated by openapi-typescript
│     ├─ api/client.ts            # openapi-fetch instance, base path, 401 → login
│     ├─ api/queries.ts           # TanStack Query hooks: projects, runs, run detail
│     ├─ state/points.ts          # Zustand store: accumulated points + cursors per run
│     ├─ state/selection.ts       # selected project/runs, synced to URL search params
│     ├─ hooks/useRunPolling.ts   # incremental polling per selected run
│     ├─ lib/series.ts            # chart grouping, Recharts row building, colors
│     ├─ lib/smoothing.ts         # debiased EMA
│     └─ components/
│        ├─ layout/AppShell.tsx, Sidebar.tsx
│        ├─ runs/RunList.tsx, RunStatusBadge.tsx
│        ├─ charts/ChartGrid.tsx, ChartSection.tsx, MetricChart.tsx, ChartToolbar.tsx
│        ├─ summary/RunSummaryTable.tsx, ConfigDiff.tsx
│        └─ auth/LoginPage.tsx
├─ examples/
│  ├─ fake_trainer.py             # random curves, optional --resume / --crash-at
│  └─ mnist_pytorch.py
└─ scripts/
   ├─ build_web.(ps1|sh)          # npm run build → server/src/mlboard_server/static
   └─ gen_api.(ps1|sh)            # export openapi.json → openapi-typescript
```

## 6. Client library (`mlboard`)

### 6.1 Public API

```python
import mlboard

run = mlboard.init(
    project: str,
    name: str | None = None,            # default: "<project>-<yyyymmdd-hhmmss>"
    config: dict | None = None,         # hyperparameters, JSON-serialisable
    tags: list[str] | None = None,
    server: str | None = None,          # default: $MLBOARD_SERVER or http://localhost:8000
    token: str | None = None,           # default: $MLBOARD_TOKEN
    run_id: str | None = None,          # required when resume=True
    resume: bool = False,
    start_step: int | None = None,      # resume only; None = last logged step + 1
    truncate: bool = False,             # resume only; delete points with step >= start_step
    mode: Literal["online", "disabled"] = "online",   # "disabled" returns a NullRun
) -> Run

run.id: str            # UUID (generated client-side for new runs) — store it in your checkpoint
run.name: str
run.start_step: int    # 0 for new runs, server-computed on resume
run.url: str           # dashboard link for this run, printed at init

run.define_metric(
    key: str,
    chart: str | None = None,           # charts with the same name overlay their series
    xlabel: str | None = None,          # default "epoch"
    ylabel: str | None = None,          # default: key
    yscale: Literal["linear", "log"] = "linear",
    goal: Literal["min", "max"] | None = None,  # for "best" in summary; default heuristic
    style: dict | None = None,          # {"color", "dash", "ymin", "ymax"} — library-neutral
)

run.log(metrics: dict[str, float], step: int | None = None)
run.finish(status: Literal["finished", "failed"] = "finished")

with mlboard.init(...) as run:   # finish() on exit; "failed" if an exception escapes
    ...
```

### 6.2 Step semantics

- **New run:** logged step = `step` as given. If `step` is omitted, auto-increment
  (0, 1, 2, … one per `log()` call).
- **Resume:** logged step = `run.start_step + step`. The trainer counts from 0 for
  the epochs it runs now; the server stores global steps.
  - `start_step=None` → server uses `last_step + 1` (normal case: 0..199 logged → resume at 200).
  - `start_step=N` → explicit, e.g. checkpoint is from epoch 200 but the crashed
    process had already logged 0..205. With `truncate=True` the stale 200..205 are
    deleted first; without it, they're overwritten as new epochs arrive.
  - A trainer that already passes global epochs uses `start_step=0`.
- Typical resume pattern:

```python
ckpt = torch.load(path)
run = mlboard.init(project="cifar10", run_id=ckpt["mlboard_run_id"], resume=True)
for epoch in range(50):                      # trainer only knows "50 more"
    ...
    run.log({"train/loss": loss, "val/acc": acc}, step=epoch)   # stored as 200..249
torch.save({..., "mlboard_run_id": run.id}, path)
```

### 6.3 Behaviour and robustness

- `log()` validates locally, converts values with `float(v)` (accepts Python,
  NumPy and 0-d torch scalars), maps NaN/±inf to `null` (JSON can't carry them;
  the dashboard shows a gap), then enqueues. It **never raises on network errors**.
  Programming errors (non-string key, non-numeric value) raise `TypeError`/`ValueError`.
- **Sender thread** (daemon): sends queued points immediately; on failure keeps
  them and retries with exponential backoff (1 s → 30 s cap). Everything stays in
  memory (a full run is tiny).
- **Heartbeat thread:** `POST /heartbeat` every 15 s while the run is open.
- **`finish()`:** stops heartbeat, flushes with a 10 s timeout, sends final status.
  Registered via `atexit`; an uncaught exception (`sys.excepthook` / context
  manager) marks the run `failed`. If the flush still fails, unsent points are
  written to `./mlboard-unsent/<run_id>.jsonl` with a warning (re-upload via
  `mlboard sync`, M5).
- **`init()` with unreachable server:** new runs proceed (client-side UUID, the
  create request is queued). Resume with `start_step=None` needs the server and
  raises a clear error; with an explicit `start_step` it can proceed offline.
- `mode="disabled"` (or `MLBOARD_MODE=disabled`) returns a `NullRun` with the same
  interface that does nothing — no `if` branches in trainer code.
- Multi-GPU: log from rank 0 only (documented; `rank` is not special-cased in v1).

## 7. Wire format and API (`/api/v1`)

All bodies are JSON. Server-side validation limits (§8.3) apply to everything.

### 7.1 Ingest — `Authorization: Bearer <MLBOARD_INGEST_TOKEN>`

| Method | Path | Body → Response |
|---|---|---|
| POST | `/runs` | `RunCreate` → `RunRef` (409 if id exists) |
| POST | `/runs/{id}/resume` | `{start_step: int \| null, truncate: bool}` → `{start_step}` |
| POST | `/runs/{id}/metrics` | `[MetricSpec]` → `{updated: n}` (upsert by key) |
| POST | `/runs/{id}/points` | `{points: [Point]}` → `{accepted: n}` (upsert by key+step) |
| POST | `/runs/{id}/heartbeat` | `{}` → `{}` |
| POST | `/runs/{id}/finish` | `{status: "finished" \| "failed"}` → `{}` |

```jsonc
// RunCreate
{ "id": "6f1c…", "project": "cifar10", "name": "resnet18-lr3e-4",
  "config": {"lr": 0.0003, "bs": 128}, "tags": ["baseline"], "host": "gpu-box" }

// MetricSpec
{ "key": "val/acc", "chart": "Accuracy", "xlabel": "epoch", "ylabel": "acc",
  "yscale": "linear", "goal": "max", "style": {"dash": "dashed"} }

// Point  (unknown keys auto-create a metric with default spec)
{ "key": "val/acc", "step": 203, "value": 0.874, "wall_time": 1766140000.12 }
```

Resume: server sets status `running`, computes `start_step = max(step) + 1` if
null, optionally deletes points with `step >= start_step`, and records a
`ResumeEvent(step, wall_time, host)` (drawn as a marker in charts).

### 7.2 Read — session cookie if `MLBOARD_UI_PASSWORD` is set (ingest token also accepted)

| Method | Path | Response |
|---|---|---|
| GET | `/projects` | `[{name, run_count, last_activity}]` |
| GET | `/runs?project=` | `[{id, name, project, status, started_at, ended_at, last_step, host, tags}]` |
| GET | `/runs/{id}` | run + `config` + `metrics: [MetricSpec]` + `resumes: [ResumeEvent]` + `summary: {key: {last, min, max, best}}` |
| GET | `/runs/{id}/points?cursor=<int>` | `{cursor: int, points: [{key, step, value}]}` |
| POST | `/auth/login` | `{password}` → sets cookie |
| POST | `/auth/logout` | clears cookie |
| GET | `/auth/me` | `{authenticated, auth_required}` |
| GET | `/healthz` | `{ok: true}` (no auth) |

`status` is `running | finished | failed | stale`; `stale` is computed on read
(`running` and last heartbeat > 60 s ago).

**Cursor:** every ingest transaction increments a global counter and stamps all
written/updated points with it (`seq`). `GET points?cursor=c` returns rows with
`seq > c` plus the new max. SQLite's single writer guarantees commit order = seq
order, so no update is ever missed — including overwrites from resume.
`cursor=0` returns the full history.

## 8. Backend (`mlboard-server`)

### 8.1 Data model (SQLModel)

```
Project      (id PK, name UNIQUE)
Run          (id UUID PK, project_id FK, name, host, config JSON, tags JSON,
              status, started_at, ended_at, last_heartbeat)
Metric       (id PK, run_id FK, key, spec JSON)             UNIQUE(run_id, key)
Point        (metric_id FK, step INT, value REAL NULL, wall_time REAL, seq INT)
              PRIMARY KEY(metric_id, step), INDEX(seq)
ResumeEvent  (id PK, run_id FK, step, wall_time, host)
Counter      (name PK, value INT)                            -- "ingest_seq"
```

SQLite pragmas: `journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout=5000`.
Schema via `create_all` in M1–M3; **Alembic** introduced in M5 before real data
matters on the cluster.

### 8.2 Settings (env vars, `.env` supported)

| Variable | Default | Purpose |
|---|---|---|
| `MLBOARD_HOST` / `MLBOARD_PORT` | `127.0.0.1` / `8000` | bind address |
| `MLBOARD_DB_PATH` | `./mlboard.db` | must be on **local disk** (not NFS/Lustre) |
| `MLBOARD_INGEST_TOKEN` | — (required) | server refuses to start without it |
| `MLBOARD_UI_PASSWORD` | unset | unset = dashboard open (OK on localhost only) |
| `MLBOARD_SECRET_KEY` | random per start | signs session cookies; set it to survive restarts |
| `MLBOARD_BASE_PATH` | `""` | when served under a reverse-proxy prefix, e.g. `/mlboard` |
| `MLBOARD_STALE_AFTER_S` | `60` | heartbeat timeout |

Start: `mlboard-server` (console script → uvicorn, single worker).
On start it logs a warning if bound to a non-loopback address without a UI password.

### 8.3 Security and limits

- Ingest token compared with `hmac.compare_digest`; missing/wrong → 401.
- UI login: password compared constant-time; session cookie signed (Starlette
  `SessionMiddleware`), `HttpOnly`, `SameSite=Lax`, `Secure` when served over HTTPS;
  simple in-memory rate limit on `/auth/login` (e.g. 5 attempts/min/IP).
- Body size ≤ 256 KB (middleware), ≤ 1000 points/request, ≤ 200 metrics/run,
  config ≤ 64 KB, key regex `^[A-Za-z0-9_\-./ ]{1,128}$`, finite step ≥ 0.
- Frontend is served same-origin → no CORS configuration needed (Vite dev server
  proxies `/api` in development).

### 8.4 Static frontend

`scripts/build_web` runs `npm run build` and copies `web/dist` into
`mlboard_server/static/`. FastAPI mounts it at `/` with SPA fallback to
`index.html`. The server injects the base path into `index.html`
(`<base href>` / `window.__MLBOARD_BASE__`) so the SPA works under a prefix.
The wheel includes `static/`, so `pip install mlboard-server` ships the UI.

## 9. Dashboard (`web/`)

### 9.1 Layout (read-only)

- **Sidebar:** project selector → run list (name, status badge, epochs, age),
  search box. Checkboxes select runs for display/comparison. Selection is stored
  in URL params (`?project=cifar10&runs=id1,id2`) so views are bookmarkable.
- **Main – Charts tab:** chart grid. Toolbar: smoothing slider (0–0.99), log-y
  toggle per chart, "show raw" toggle.
- **Main – Summary tab:** table of selected runs — status, epochs, duration, host,
  last/best per metric, plus **config diff** (only keys that differ, highlighted).
- **Login page** shown when `/auth/me` says auth is required and missing.

### 9.2 Data flow

1. TanStack Query: `/projects`, `/runs?project=` (refetch every 10 s), `/runs/{id}`.
2. `useRunPolling(runId)`: fetch `points?cursor=0`, then every 5 s
   `points?cursor=<last>`; merge into the Zustand store
   `pointsByRun[runId][key] = Map<step, value|null>`. Stop polling once the run is
   `finished`/`failed` and a final fetch returned nothing new.
3. `lib/series.ts` derives charts from metric specs of all selected runs:
   - **chart id** = `spec.chart ?? key`.
   - **sections:** charts with an explicit `chart` name go to a top "Charts"
     section; auto charts are grouped by key prefix (`train/…`, `val/…`, rest →
     "General").
   - **series** = (run × metric key). Single run: color per metric key.
     Multiple runs: color per run, dash style per metric key.
   - Spec conflicts across runs (different `ylabel` for the same chart): first run wins.
   - Builds Recharts rows `[{step, "<run>:<key>": value, …}]` sorted by step.

### 9.3 `MetricChart` (Recharts)

- `LineChart` + `Line` per series, `isAnimationActive={false}`, `dot={false}`,
  `connectNulls={false}` (NaN → gap), shared `Tooltip`, `Legend`.
- Smoothing: debiased EMA (TensorBoard-style) computed in the browser; raw line
  drawn faint behind when enabled.
- Log scale: `YAxis scale="log" domain={["auto","auto"]}`, non-positive values dropped.
- Resume events: dashed `ReferenceLine x={step}` per resume, labelled on hover.
- `style.ymin/ymax` → `YAxis domain`; `style.color/dash` → `stroke`/`strokeDasharray`.
- Built on shadcn `Card` + shadcn chart primitives where they fit.

### 9.4 "Best" value

`goal` from spec; if unset: key contains `loss`, `err`, `mse`, `mae` → `min`,
otherwise `max`. Computed server-side in the run summary.

## 10. Development workflow

```powershell
uv sync                                     # Python workspace (client + server)
uv run mlboard-server                       # API on http://127.0.0.1:8000 (needs MLBOARD_INGEST_TOKEN)
cd web; npm install; npm run dev            # Vite on :5173, proxies /api → :8000
uv run python examples/fake_trainer.py --epochs 50 --delay 1
```

- API contract change → `scripts/gen_api` regenerates `web/openapi.json` and
  `web/src/api/schema.d.ts`; commit both. CI/`pytest` check that the committed
  `openapi.json` matches the server (contract test).
- A client contract test checks that `mlboard/types.py` serialises to payloads
  the server schemas accept.
- PyCharm: open repo root, interpreter = uv environment at `.venv`; run configs
  for `mlboard-server`, `fake_trainer.py`, and an npm config for `dev`.

## 11. Testing

| Layer | Tool | What |
|---|---|---|
| Server | pytest + FastAPI `TestClient`, temp SQLite | auth 401/200, upsert idempotency, NaN → null, resume start-step/truncate, cursor never misses updates, stale status, limits (413/422) |
| Client | pytest + real server in a thread (fixture) | log → stored, retry after server comes up, finish/failed on exception, resume offsets, NullRun, unsent JSONL fallback |
| Web | vitest | `series.ts` grouping/coloring, EMA, row building; one smoke render of `MetricChart` |
| End-to-end | manual script | `fake_trainer.py --crash-at 20` then `--resume --epochs 10` → 30 contiguous epochs with marker |

## 12. Milestones

Each milestone ends in something runnable.

### M0 — Scaffold
- uv workspace with `client` and `server` packages, ruff, pytest.
- `web/` from Vite React-TS template; shadcn init; add Recharts, TanStack Query,
  Zustand, openapi-fetch, openapi-typescript, vitest.
- `.gitignore`, README stub, `scripts/`.
- **Done when:** `uv run pytest` and `npm run dev` both run (empty tests pass).

### M1 — Ingest end-to-end (no UI)
- Server: settings, DB + models, ingest endpoints (create run, metrics, points,
  heartbeat, finish), ingest auth, upsert, seq counter, limits, `/healthz`.
- Read endpoints: `/projects`, `/runs`, `/runs/{id}`, `/runs/{id}/points`.
- Client: `init`, `Run.log`, `define_metric`, `finish`, context manager, sender +
  heartbeat threads, retry/backoff, NaN handling, `NullRun` / `mode="disabled"`.
- `examples/fake_trainer.py`.
- **Done when:** fake trainer logs 3 metrics × 50 epochs; data visible via
  `/runs/{id}/points`; killing/restarting the server mid-run loses no points;
  server + client tests green.

### M2 — Dashboard, single run
- `gen_api` script + generated types, API client, Vite proxy.
- AppShell, sidebar (projects, run list, status badges), selection in URL.
- Polling hook + points store, chart sections/grid, `MetricChart` with charts
  from specs, default specs for undeclared metrics.
- **Done when:** while the fake trainer runs, its curves grow in the browser
  every ~5 s without reload.

### M3 — Lifecycle and resume
- Resume endpoint (start step, truncate, ResumeEvent), client resume path and
  step offsetting, `run.url` printing.
- Status handling: `failed` via excepthook/context manager, `stale` via heartbeat.
- Resume markers in charts.
- **Done when:** train 20 epochs → kill → resume for 10 → dashboard shows epochs
  0..29 contiguous with a marker at 20; the killed run showed `stale` in between.

### M4 — Compare and inspect
- Multi-run overlay (color per run, dash per key), smoothing slider + raw toggle,
  log-y toggle, style vocabulary.
- Summary tab: last/best per metric (with `goal`), config diff.
- **Done when:** two fake runs with different configs can be compared in one
  view; summary highlights differing hyperparameters.

### M5 — Hardening and deployment readiness
- UI password login (session cookie, login page, rate limit), startup warning
  when exposed without password.
- `MLBOARD_BASE_PATH` support (server + SPA).
- Alembic migrations (baseline from current schema).
- Client: unsent JSONL fallback + `mlboard sync`; global facade
  (`mlboard.init` sets current run, `mlboard.log`/`mlboard.finish` delegate).
- `build_web` → bundled static files in server wheel; optional `Dockerfile` and
  Apptainer `.def`.
- Deployment docs for localhost and cluster (§13).
- **Done when:** a fresh venv with only the built server wheel serves API + UI
  behind a password; `examples/mnist_pytorch.py` logs to it.

### Later (not scheduled)
SSE push; Lightning/HF callbacks; resume by run name; more plot kinds
(histogram over time, images, text); tags/rename/delete in UI; wall-time x-axis;
multi-user tokens.

## 13. Deployment path

### Phase A — localhost (now)
- Server and training on the same Windows machine, `MLBOARD_HOST=127.0.0.1`.
- Set `MLBOARD_INGEST_TOKEN` once (server `.env`, user env var `MLBOARD_TOKEN`
  for trainers). UI password optional.

### Phase B — university cluster (later)
Open points to clarify with the cluster admins before M5 deployment:
1. **Where may a long-running service live?** Login nodes usually forbid it; look
   for a service/VM node or a "persistent services" offering.
2. **Runtime:** plain `pip install` in a venv (always works) vs. Apptainer
   (Docker is usually unavailable).
3. **Storage:** put `mlboard.db` on node-local disk — SQLite locking is
   unreliable on NFS/Lustre. Back it up by copying the file (or `sqlite3 .backup`).
4. **Reachability:**
   - Compute nodes → service: internal network, `MLBOARD_SERVER=http://<svc-node>:8000`.
   - You → service from anywhere, options in order of preference:
     a) university VPN + direct access to the service port,
     b) SSH tunnel: `ssh -L 8000:<svc-node>:8000 <user>@<login-node>` then use
        `http://localhost:8000` (works for browser *and* a local trainer),
     c) reverse proxy with TLS on a public host, if the university allows it
        (`MLBOARD_BASE_PATH` covers sub-path hosting).
   - Anything not tunnelled/VPN'd **must** use HTTPS and have the UI password set.

## 14. Open questions

- Exact cluster setup (Phase B items 1–4) — needed before M5 deployment, not before.
- Should `stale` runs ever be auto-marked `failed` after a long timeout (e.g. 24 h)?
- Do any of the Scatool chart/shadcn components transfer directly (themes,
  chart card, legend)? Check at M2.
