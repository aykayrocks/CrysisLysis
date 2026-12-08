# CrysisLysis

CrysisLysis is a medicine supply intelligence demo. It uses synthetic facility inventory and consumption data to highlight stockout and expiry risks, suggest feasible stock transfers, and estimate procurement needs. Recommendations include their calculated rationale, and proposed transfers require a human approval. It is a decision support demo, not a clinical system; all data is synthetic and the calculations do not establish real world benefit.

## Architecture

- **Active frontend:** `frontend/` is the React and TypeScript application, built with Vite. It makes same-origin `/api` requests and is the frontend to use for current development and planned hosting.
- **Python backend:** `medsupply.py` is a standard-library HTTP JSON API with the supply analysis engine, authentication and SQLite persistence.
- **Legacy frontend:** root `index.html` and `static/` are the original vanilla JavaScript application. The backend still serves them at `/`; they remain in the repository and are not required by the React bundle, but have not been removed.
- **Local database:** `medsupply.db` is created and seeded on first backend start. Docker stores it at `/data/medsupply.db`.

Vite proxies `/api` to the local Python server during development. Production hosting needs an API route to the separately hosted Python backend; Vite's proxy is development-only.

## Local development

Requirements: Python 3.12+, Node.js/npm. The backend has no third-party Python dependencies.

Start the backend from the repository root:

```sh
python medsupply.py
```

On first start the backend seeds a synthetic dataset. Set `MS_SEED_PASSWORD` before that first start to choose the shared seeded account password; otherwise it generates one and reports it in the local process output. These accounts are demo credentials and must not be treated as production identities.

In another terminal, start the React app:

```sh
cd frontend
npm install
npm run dev
```

Open the Vite address shown in the terminal (by default `http://127.0.0.1:5173`). Set `API_TARGET` if the backend is not listening at `http://127.0.0.1:8000`. The original vanilla application remains at `http://127.0.0.1:8000` when run by the Python server.

## Tests and production build

From the repository root, run backend unit, integration and security tests:

```sh
python -m unittest -v test_medsupply
```

Build the React production bundle:

```sh
cd frontend
npm run build
```

The generated static bundle is written to `frontend/dist/`. `npm run preview` serves that built frontend locally, but does not provide a production API proxy.

## Deployment readiness

The intended frontend host is Vercel and the Python API must be hosted separately. Vercel `vercel.json` external rewrites require a concrete destination; they do not interpolate a project runtime environment variable into that destination. The repository therefore provides a Vercel Node function at `frontend/api/[...path].ts` that forwards `/api/*` to the `BACKEND_URL` environment variable at runtime. Configure `BACKEND_URL` in the Vercel project to the HTTPS **origin only** of the deployed Python API (for example, a scheme and host, with no path, credentials, query, or fragment) before deploying. Without it, the API function returns 503. No backend URL is committed here. Keep browser calls same-origin; the proxy passes session cookies and backend `Set-Cookie` attributes, including `HttpOnly`, `Secure` and `SameSite=Strict`. CORS is not enabled.

Use the root `Dockerfile` for the Python backend. Supply a persistent volume mounted at `/data`; the SQLite database must survive container restarts. Set `MS_PROD=1`, choose `MS_ACCESS=readonly` or `signin`, set a strong `MS_SEED_PASSWORD` before the initial seed, and let the host provide `PORT`. Do not expose seeded admin accounts or credentials in public logs. A separate API host still needs an HTTPS endpoint reachable by the Vercel function.

The backend stores session records, rate limit counters and demo state in process memory. Deploy exactly one backend instance unless those stores are redesigned for shared persistence; multiple instances can reject valid sessions or disagree on demo state. SQLite also requires shared persistent storage and is unsuitable for concurrent independent server instances.

If the backend is behind another reverse proxy or the Vercel function, configure `MS_TRUSTED_PROXIES` as a comma-separated list of the exact trusted proxy IPs or CIDR ranges that can connect directly to the backend. The backend only uses `X-Forwarded-For` when the immediate TCP peer matches this list, then walks the forwarded chain from the right. Do not trust all addresses (`0.0.0.0/0` or `::/0`). Preserve a reliable fixed egress range for the proxy; if the hosting platform cannot provide one, leave the variable unset and rate limiting will key on the immediate peer address. Rate limiting remains enabled either way.

Before a public deployment, provision the backend URL, HTTPS, persistent storage and initial admin credentials; configure the Vercel environment variable and backend trusted proxy range where available; then validate the deployed cookie and login flow. Deployment has not yet occurred. The public demo access mode is read-only; sign-in and role-protected operations remain available according to backend configuration.

## Implemented methodology and limitations

There is no LLM or trained neural network. Demand estimates use recent consumption; stockout, surplus, expiry and procurement values use deterministic calculations, and transfer proposals are feasibility checked. All data is synthetic, consumption is weekly, expiry is not batch-level, forecasts ignore seasonality, and transport is represented by distance. SQLite is not encrypted at rest. Sessions and rate limits are in memory. Automated browser and accessibility audits have not been run, so no WCAG compliance claim is made.

See `docs/migration/` for the API contract and legacy feature inventory. Screenshots are in `docs/screenshots/`. No licence has been selected; add a `LICENSE` before publishing if reuse terms are needed.
