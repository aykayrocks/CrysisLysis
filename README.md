# CrysisLysis

**AI-assisted medicine supply intelligence for smarter inventory management and redistribution.**

[![Live Demo](https://img.shields.io/badge/Live%20Demo-Visit%20CrysisLysis-16a34a?style=for-the-badge)](https://crysislysis-frontend.vercel.app/)

CrysisLysis is a medicine supply intelligence platform that helps identify potential stockouts, detect expiry and surplus risks, estimate procurement requirements, and recommend feasible medicine redistribution between healthcare facilities.

Instead of treating inventory shortages and excess stock as isolated problems, CrysisLysis brings supply analysis and redistribution recommendations into one decision-support workflow.

**AI recommends. Authorised humans decide.**

> **Demo notice:** CrysisLysis is a demonstration and decision-support project. It currently uses synthetic facility inventory and consumption data. It is not a clinical system, and its outputs should not be treated as real-world medical or procurement advice.

## Live Application

**Try it here:** https://crysislysis-frontend.vercel.app/

The frontend is deployed on Vercel, with the Python API hosted separately on Railway.

## Key Features

- **Stockout Prediction:** Identifies medicines at risk of running out based on recent consumption and available stock.
- **Expiry Risk Detection:** Highlights medicines approaching expiry and potential inventory waste.
- **Surplus Identification:** Detects stock that may be available for redistribution without compromising the supplying facility's requirements.
- **Intelligent Redistribution:** Evaluates potential transfers between facilities while checking stock constraints, safety requirements and feasibility.
- **Procurement Estimation:** Estimates additional procurement requirements after considering available stock and pending transfers.
- **Explainable Recommendations:** Provides calculated reasoning behind suggested actions rather than presenting unexplained recommendations.
- **Human-in-the-Loop Approval:** Transfer proposals require authorisation from permitted personnel before execution.
- **Role-Based Access:** Separates administrative, facility-management and read-only researcher access.
- **Auditability:** Records operational actions to support accountability.

## How It Works

1. **Analyse:** Evaluate facility inventory and consumption data.
2. **Identify:** Detect stockout risks, surplus inventory and expiry exposure.
3. **Recommend:** Identify feasible redistribution opportunities and procurement requirements.
4. **Validate:** Check transfer quantities against stock constraints and facility requirements.
5. **Approve:** Require authorised human approval before a proposed transfer is executed.

## Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React, TypeScript, Vite |
| Backend | Python, standard-library HTTP server |
| Database | SQLite |
| API | JSON-based REST-style endpoints |
| Frontend hosting | Vercel |
| Backend hosting | Railway |
| Deployment | Docker |

## Architecture

- `frontend/` — Active React and TypeScript application.
- `frontend/api/` — Vercel serverless API proxy forwarding requests to the Python backend.
- `medsupply.py` — Backend API, authentication, SQLite persistence and supply-analysis engine.
- `test_medsupply.py` — Backend unit, integration and security tests.
- `Dockerfile` — Container configuration for backend deployment.
- `index.html` and `static/` — Retained original vanilla JavaScript application and legacy assets.

The React frontend makes same-origin `/api` requests. In production, the Vercel API function forwards these requests to the Railway backend using the `BACKEND_URL` environment variable.

## SQLite data integrity

Every backend SQLite connection enables foreign-key enforcement. The schema
relates users and inventory to their facilities and medicines, consumption
records to facilities and medicines, transfers to their source/destination
facilities, medicine and users, and audit entries to their user when present.

On startup, a versioned migration adds the missing constraints to existing
databases. It checks for orphaned references before rebuilding affected tables,
preserves their data, explicit indexes and triggers, and stops without
rebuilding if orphaned rows are found.

## Access control

CrysisLysis supports configurable access modes:

| Mode | Behaviour |
|---|---|
| `open` | Visitors receive administrator access. Intended for local development only. |
| `readonly` | Visitors receive researcher-level access. |
| `signin` | Users must authenticate before accessing protected functionality. |

### Roles

| Role | Access |
|---|---|
| Admin | Administrative operations and system-wide management. |
| Manager | Operations scoped to the assigned facility. |
| Researcher | Analysis, reports and permitted simulation functionality. |
| Readonly visitor | Researcher-level demo access without an account. |

Production deployments should use an explicitly selected access mode.

## Researcher simulation sandbox

Researchers and readonly visitors can explore hypothetical
inventory and transfer scenarios without modifying persistent
application data.

- Simulation changes are isolated by session.
- Simulated inventory, procurement and transfer state is
  maintained separately from the main database.
- Simulation operations do not modify real inventory records.
- Per-session and aggregate state limits prevent unbounded
  memory consumption.
- Expired sessions release their associated simulation state.

The sandbox is intended for experimentation and demonstration,
not execution of real medicine transfers.

## Evaluation methodology

The evaluation module compares operational stockout predictions
against a historical mean baseline.

It reports:

- Mean Absolute Error (MAE) for demand estimation.
- Stockout classification metrics, including F1.
- Comparative performance of the operational method and baseline.

### Evaluation limitations

- Evaluation data is synthetic.
- Historical consumption is represented in weekly intervals.
- Partial evaluation horizons assume uniform demand within a week.
- Results do not establish performance on real-world hospital
  inventory datasets.
- The system does not use a trained machine learning model.

## Requirements traceability

| Requirement | Implementation | Verification |
|---|---|---|
| Stockout risk identification | Inventory analysis engine | Backend tests |
| Expiry risk identification | Expiry analysis | Backend tests |
| Surplus identification | Surplus calculations | Backend tests |
| Feasible redistribution | Transfer recommendation engine | Transfer validation tests |
| Human approval | Transfer proposal and approval workflow | Authorization and approval tests |
| Procurement estimation | Procurement calculation engine | Evaluation and API tests |
| Role-based access | Backend authentication and authorization | Security tests |
| Simulation isolation | Session-scoped demo state | Sandbox regression tests |
| Evaluation transparency | Historical mean baseline and operational metrics | Evaluation tests |
| SQLite referential integrity | Per-connection foreign-key enforcement and versioned migration | Invalid-reference, migration-preservation and orphan-abort tests |

## Local Development

### Requirements

- Python 3.12+
- Node.js and npm

The Python backend uses only the Python standard library.

### 1. Clone the repository

```bash
git clone https://github.com/aykayrocks/CrysisLysis.git
cd CrysisLysis
```

### 2. Start the backend

From the repository root:

```bash
python medsupply.py
```

The backend starts locally on port `8000` by default and creates a seeded synthetic dataset when the database does not exist.

For local development, you can configure environment variables using `.env.example` as a reference.

### 3. Start the frontend

Open another terminal:

```bash
cd frontend
npm install
npm run dev
```

Open the Vite development URL shown in the terminal, usually:

```text
http://localhost:5173
```

Vite proxies API requests to the local Python backend. Set `API_TARGET` if the backend runs at a different address.

## Running Tests

From the repository root:

```bash
python -m unittest -v test_medsupply
```

### Build the frontend

```bash
cd frontend
npm run build
```

The production build is generated in `frontend/dist/`.

## Deployment

The application is deployed using two separate services:

- **Frontend:** Vercel, with `frontend/` configured as the project root.
- **Backend:** Railway, using the root `Dockerfile`.

The Vercel project requires the following environment variable:

```text
BACKEND_URL=https://crysislysis-production.up.railway.app
```

Use the HTTPS origin of the deployed backend, without an API path, credentials, query string or fragment.

For per-client rate limiting through Vercel, configure `MS_PROXY_SECRET` as the same long, random server-side secret in both Vercel and Railway. Do not commit the real value or expose it to client-side code. Vercel forwards its client-IP header with this authenticated secret; if authentication is unavailable or the IP is invalid, Railway falls back to the network peer IP.

The backend uses SQLite and requires persistent storage mounted at `/data`, with:

```text
MS_DB=/data/medsupply.db
```

The backend stores session records, rate-limit counters and demo state in process memory. It should run as a single backend instance unless these components are redesigned for shared persistence.

## Continuous integration

GitHub Actions runs automated checks on repository changes.

The workflow:

1. Sets up Python 3.12 and Node.js 22.
2. Runs the backend test suite.
3. Installs frontend dependencies using `npm ci`.
4. Builds the React frontend.

Workflow configuration:
`.github/workflows/ci.yml`

## Security

Security-related design decisions and reporting guidance are
documented in [SECURITY.md](SECURITY.md).

The application includes:

- Role-based access controls.
- Session-based authentication.
- Request rate limiting.
- Input validation.
- Security response headers.
- Audit logging.
- Isolated researcher simulation state.

See SECURITY.md for security reporting guidance.

## Methodology and Limitations

CrysisLysis currently uses deterministic supply-analysis calculations rather than a trained machine-learning model or LLM.

- Demand estimates are based on recent consumption.
- Stockout, surplus, expiry and procurement assessments use calculated inventory constraints.
- Transfer proposals are checked for feasibility before being recommended.
- All demonstration inventory and consumption data is synthetic.
- Consumption is represented weekly.
- Expiry calculations are not batch-level.
- Forecasts do not currently account for seasonality.
- Transportation is represented using distance.
- SQLite data is not encrypted at rest.
- Sessions and rate-limit counters are stored in memory.

These limitations are important when interpreting recommendations. The platform demonstrates an inventory decision-support workflow, not a validated real-world supply-chain forecasting system.

## Project Structure

```text
CrysisLysis/
├── frontend/
│   ├── api/
│   └── src/
├── static/
├── docs/
│   ├── migration/
│   └── screenshots/
├── medsupply.py
├── test_medsupply.py
├── Dockerfile
├── .env.example
├── README.md
└── index.html
```

## Future Scope

Potential directions for further development include:

- Machine-learning-based demand forecasting.
- Seasonality-aware consumption modelling.
- Batch-level expiry tracking.
- More detailed transportation and logistics modelling.
- Validation using real-world, appropriately governed healthcare supply data.

---

**CrysisLysis — Turning medicine supply data into actionable decisions.**