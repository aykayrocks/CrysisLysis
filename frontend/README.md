# CrysisLysis React frontend (migration in progress)

Status: **Phase 1 scaffold only.** No application page has been migrated. The existing vanilla frontend still runs from the Python server and is the production frontend until cutover. See `docs/migration/` for the baseline, API contract and feature inventory.

## Run both servers
```
# terminal 1: Python backend (unchanged), http://127.0.0.1:8000
python medsupply.py

# terminal 2: React dev server, http://127.0.0.1:5173 (proxies /api to the backend)
cd frontend
npm install
npm run dev
```
Open http://127.0.0.1:5173/ for the React scaffold (a connectivity check) and http://127.0.0.1:8000/ for the existing application. Set `API_TARGET` if the backend is not on port 8000.

## Why a proxy
The browser only ever talks to one origin. Vite forwards `/api` to Python, so the `HttpOnly` `SameSite=Strict` session cookie and the `X-Requested-With` CSRF header behave exactly as in production, and no CORS headers are needed (the backend sends none).

## Scripts
`npm run dev` development server, `npm run build` type-check and production build to `dist/`, `npm run preview` serve the build.

## Layout
```
frontend/
  index.html          Vite entry
  vite.config.ts      dev server and /api proxy
  tsconfig.json       strict TypeScript
  src/main.tsx        React root with HashRouter
  src/App.tsx         routes
  src/api/client.ts   typed fetch wrapper (same contract as static/js/api.js)
  src/api/types.ts    types written from docs/migration/API_CONTRACT.md
  src/pages/Diagnostics.tsx   Phase 1 connectivity check (temporary)
```
