# MediSupply AI

**Intelligent Medicine Supply. Smarter Healthcare Decisions.**

MediSupply AI is a full-stack healthcare medicine supply-chain intelligence platform built for hospitals, clinics, and pharmacy operations teams. It predicts medicine stockouts, detects avoidable expiry waste with FEFO (First-Expired, First-Out) modeling, recommends safe inter-facility transfers, plans net procurement, simulates demand/supply shocks, and includes a database-grounded **MediSupply AI Assistant**.

> **Simulated Demo Data Only**: All facility, user, consumption, and batch inventory records are synthetically generated for demonstration. Zero real patient data or protected health information (PHI) is stored or processed.

---

## Implemented Modules (12 Complete Views)

1. **Executive Dashboard (`/`)** — Clickable KPIs, network supply health score, facility & date-range filters (`7d / 14d / 30d`), stockout risk distribution, historical vs. forecast demand, category valuation, facility matrix, and **Today's Recommended Actions**.
2. **Facility Inventory (`/inventory`)** — Complete Medicine & Batch CRUD (`Add medicine`, `Receive batch`, edit details/policies, `Dispense (FEFO)`, safe archival/delete with confirmation), CSV bulk import with validation preview, CSV export, sorting, and pagination.
3. **Stockout Intelligence (`/stockouts`)** — Weighted moving average + OLS trend slope + z-score safety buffers, plain-language explanations, interactive 14–90d trajectory charts with 90% confidence bands, and Explainable AI drawer.
4. **Expiry Intelligence (`/expiry`)** — Groups batches into `Already Expired`, `≤ 7 Days`, `8–30 Days`, `31–60 Days`, and `> 60 Days`, models realistic FEFO consumption before expiry, blocks distributing expired stock, and supports confirmation-gated expired write-offs.
5. **Smart Redistribution (`/redistribution`)** — Matches surplus/near-expiry lots to deficit clinics while protecting source safety stock and cold-chain rules. Includes **Preview transfer**, **Submit for approval** (`pending_approval`), **Approve / Reject**, **Mark in transit**, and **Complete receipt**.
6. **Procurement Planner (`/procurement`)** — Sizes purchase orders net of open pipeline and redistribution offsets, with adjustable demand/lead-time planning assumptions, supplier PO creation, and receiving into stock.
7. **What-If Simulator (`/simulation`)** — Non-destructive stress-testing for demand surges/drops, supplier delays, and facility stock losses with explicit calculation explanations.
8. **Network & Facilities (`/network`)** — Network-wide medicine finder (availability + redistribution eligibility) and side-by-side facility coverage/capacity comparison.
9. **Medicine Intelligence Profiles (`/medicines` & `/medicines/:id`)** — Searchable medicine directory and 360-degree medicine intelligence profiles.
10. **Alerts & Audit Log (`/alerts`)** — Deduplicated alert centre with severity filtering and read acknowledgements, plus immutable actor/role audit history.
11. **MediSupply AI Assistant (`/assistant` & floating drawer)** — Grounded natural-language Q&A separating database facts, calculated predictions, and proposed navigation actions.
12. **User & Facility Settings (`/settings`)** — RBAC permissions overview, current session scope, and Network Admin user/facility configuration + token-gated demo reset.

---

## Tech Stack & Architecture

- **Frontend**: React 18, TypeScript (strict), Vite, Tailwind CSS (*Clinical Teal & Midnight* design system: `#10243A`, `#0D9488`, `#F4F7FA`, `#172B3A`), Recharts, Lucide icons, React Router.
- **Backend**: Python 3.11+, FastAPI, SQLAlchemy 2.0, Pydantic v2.
- **Database**:
  - **Production / Persistent Deployment**: PostgreSQL via `DATABASE_URL` (e.g., Cloud SQL PostgreSQL).
  - **Local / Demo Mode**: SQLite (`DATABASE_PATH`, WAL mode + foreign keys) when `DATABASE_URL` is unset.
- **Deployment**: Multi-stage `Dockerfile` (Node 20 build → Python 3.11 slim runtime) targeting Google Cloud Run (`$PORT`).

---

## Security & Role-Based Access Control (RBAC)

- **Password Hashing**: Salted PBKDF2-HMAC-SHA256 (`200,000` iterations).
- **Session Tokens**: HMAC-SHA256 signed bearer tokens (`JWT_SECRET_KEY`).
- **Roles (Enforced Server-Side)**:
  - **Network Administrator** (`admin` / `DemoAdmin!2026`): Full access across all facilities, user/facility settings, medicine CRUD, safe archival, and approvals.
  - **Hospital Administrator** (`north_admin` / `DemoNorth!2026`): Scoped to *North Valley General Hospital* (cross-facility writes rejected with `403`).
  - **Inventory Manager** (`hub_manager` / `DemoHub!2026`): Scoped to *Metro Central Medical Center*; submits transfers for approval (`pending_approval`).
  - **Read-Only Viewer** (`viewer` / `DemoViewer!2026`): Read-only analytics; all mutations rejected with `403`.
- **Protections**: Rate limiting (`429`) on `/auth/login`, `/assistant/chat`, and `/admin/*`; fail-closed `ADMIN_API_TOKEN` (`503` when unset) on `/api/v1/admin/reset-demo-data`; parameterized ORM queries; security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`).

---

## Local Development Setup

### 1. Backend
```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate  |  macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt
uvicorn app.main:app --reload --port 8000
```

### 2. Frontend
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`.

### 3. Tests & Verification
```bash
# Backend lint + tests
cd backend
ruff check app tests
pytest -v

# Frontend typecheck + tests + build
cd frontend
npm run typecheck
npm test
npm run build
```

---

## Docker & Google Cloud Run Deployment

### Build & Run Locally with Docker (if Docker Desktop is installed)
```powershell
docker build -t medisupply-ai .
docker run -p 8080:8080 `
  -e ENVIRONMENT=demo `
  -e JWT_SECRET_KEY="replace-with-32-plus-char-random-secret" `
  -e ADMIN_API_TOKEN="replace-with-admin-reset-token" `
  medisupply-ai
```

> **If Docker is not installed locally**: Google Cloud Build builds the container remotely in the cloud directly from your local folder using `--source .` or `gcloud builds submit`—no local Docker Desktop installation is required.

### Required Google Cloud APIs
```powershell
gcloud services enable `
  run.googleapis.com `
  cloudbuild.googleapis.com `
  artifactregistry.googleapis.com `
  sqladmin.googleapis.com `
  secretmanager.googleapis.com
```

### Persistent Cloud Run Deployment (Cloud SQL PostgreSQL + Secret Manager)
Run from Windows PowerShell in the project root:

```powershell
# 1. Create Cloud SQL PostgreSQL instance and database
gcloud sql instances create medisupply-pg `
  --database-version=POSTGRES_15 `
  --tier=db-f1-micro `
  --region=us-central1

gcloud sql databases create medisupply --instance=medisupply-pg
gcloud sql users create medisupply_app --instance=medisupply-pg --password="STRONG_DB_PASSWORD"

# 2. Store secrets in Google Secret Manager (use -NoNewline or plain text stdin without trailing newline)
$PROJECT_ID = (gcloud config get-value project)
$DB_URL = "postgresql+psycopg2://medisupply_app:STRONG_DB_PASSWORD@/medisupply?host=/cloudsql/${PROJECT_ID}:us-central1:medisupply-pg"
$JWT_SECRET = [Convert]::ToBase64String((1..48 | ForEach-Object { Get-Random -Minimum 0 -Maximum 256 }))
$ADMIN_TOKEN = [Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Minimum 0 -Maximum 256 }))

$DB_URL | gcloud secrets create medisupply-db-url --data-file=-
$JWT_SECRET | gcloud secrets create medisupply-jwt-secret --data-file=-
$ADMIN_TOKEN | gcloud secrets create medisupply-admin-token --data-file=-

# 3. Grant Cloud Run runtime service account access to secrets and Cloud SQL Client role
# (Default compute service account: PROJECT_NUMBER-compute@developer.gserviceaccount.com)

# 4. Build in Cloud Build & Deploy to Cloud Run
gcloud run deploy medisupply-ai `
  --source . `
  --region us-central1 `
  --platform managed `
  --port 8080 `
  --cpu 1 `
  --memory 1Gi `
  --concurrency 40 `
  --min-instances 0 `
  --max-instances 3 `
  --timeout 60 `
  --allow-unauthenticated `
  --add-cloudsql-instances "${PROJECT_ID}:us-central1:medisupply-pg" `
  --set-env-vars "ENVIRONMENT=production,LOG_LEVEL=INFO,ALLOWED_ORIGINS=https://YOUR_SERVICE_URL.run.app" `
  --set-secrets "DATABASE_URL=medisupply-db-url:latest,JWT_SECRET_KEY=medisupply-jwt-secret:latest,ADMIN_API_TOKEN=medisupply-admin-token:latest"
```

### Runtime Validation, Migrations & Health Check
- **Health Check Endpoint**: Configure Cloud Run HTTP startup/liveness probes on **`/api/v1/health`** (port `8080`, checks live DB connectivity via `SELECT 1` and returns HTTP `200` or `503`).
- **Schema & Seeding**: On first startup against an empty PostgreSQL database, MediSupply AI initializes tables via SQLAlchemy `Base.metadata.create_all` and safely seeds the simulated dataset once (`IntegrityError`-guarded for concurrent instance startups). Future table-column alterations on an existing database should add Alembic migrations.
- **Fail-Closed Secrets**: With `ENVIRONMENT=production`, startup aborts cleanly if `JWT_SECRET_KEY` (<32 chars), wildcard `ALLOWED_ORIGINS=*`, or missing `DATABASE_URL` (unless `ALLOW_EPHEMERAL_SQLITE=true`) is detected.
- **Ephemeral Demo Option**: To deploy a temporary demo without Cloud SQL, omit `--add-cloudsql-instances` / `DATABASE_URL` and set `ENVIRONMENT=demo` (uses SQLite at `/tmp/medisupply.db`, which resets when instances recycle or scale to zero).
