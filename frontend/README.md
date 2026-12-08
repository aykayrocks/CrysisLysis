# CrysisLysis React frontend

This is the active React and TypeScript frontend for CrysisLysis, a medicine supply intelligence demo. It presents synthetic inventory and consumption analysis, including stockout and expiry risks, proposed transfers, and procurement recommendations. The Python backend remains the source of API behavior, authentication, calculations and SQLite persistence. The original vanilla frontend at the repository root (`index.html` and `static/`) is retained; Python still serves it at `/` for legacy use.

## Run locally

Start the Python backend from the repository root in one terminal:

```sh
python medsupply.py
```

Then start Vite in another:

```sh
cd frontend
npm install
npm run dev
```

Open the Vite URL, normally `http://127.0.0.1:5173`. Vite forwards same-origin `/api` requests to `http://127.0.0.1:8000`. Set `API_TARGET` to change the backend origin for local development. The backend has no third-party Python dependencies; Node.js/npm are required for the frontend.

## Build and test

Create the production frontend bundle with:

```sh
npm run build
```

Vite writes the static output to `dist/`. `npm run preview` serves that bundle locally, but it does not configure production API routing. Run backend tests from the repository root:

```sh
python -m unittest -v test_medsupply
```

## Deployment

For Vercel, set the project root to `frontend`. `api/[...path].ts` is a Node function that proxies `/api/*` to the backend origin in the server-side `BACKEND_URL` environment variable. Configure that variable in Vercel before deploying: it must be the deployed Python backend's HTTPS origin only, without a path or credentials. The repository intentionally has no backend URL. The function preserves the browser's same-origin session cookie flow and forwards backend cookie attributes such as `Secure` and `SameSite=Strict`; it does not enable CORS.

Host the Python backend separately using the root `Dockerfile`. Mount persistent storage at `/data` for `/data/medsupply.db`, use one backend instance because sessions, rate limits and demo state are in memory, and respect the host-assigned `PORT`. For proxy-aware rate limiting, configure the backend's `MS_TRUSTED_PROXIES` only with direct trusted-proxy IP ranges. Deployment also requires HTTPS and an initial seeded admin password. See the root `README.md` for full deployment prerequisites and limitations. No deployment has been performed.
