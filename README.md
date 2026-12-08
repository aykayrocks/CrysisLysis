# CrysisLysis

**AI-assisted medicine supply intelligence.** CrysisLysis predicts medicine shortages before they happen, finds surplus stock at other facilities, checks whether a transfer is feasible, and recommends what still needs to be purchased. Every recommendation explains itself, and a person approves every transfer.

![Hero](docs/screenshots/01-hero.png)
![Overview dashboard](docs/screenshots/02-overview.png)

## 1. Problem statement
A patient may need an essential medicine that the local pharmacy has run out of, while a nearby facility holds unused stock of the same medicine. Facilities have poor visibility of each other's inventory, no forecast of when they will run short, and no coordinated way to redistribute stock before it expires.

## 2. Why it matters
The problem is not always that medicine does not exist. It is that available stock is not visible, predicted or allocated efficiently. Shortages delay care, and surplus that expires unused wastes money.

## 3. Objectives
1. Predictive stockout intelligence. 2. Medicine expiry intelligence. 3. Smart redistribution between facilities. 4. Intelligent procurement planning. 5. Decision explanations grounded in the system's own calculations.

## 4. Key features
- Hero page, then a dashboard: summary metrics, interactive stockout forecast with tooltips, facility network map, AI recommendation panel, redistribution plan, expiry summary, simulated impact.
- Persistent collapsible sidebar with nine modules: Overview, Predictions, AI Recommendations, Redistribution, Procurement, Expiry, Inventory, Reports, Settings. Sign In and Sign Up sit at the bottom.
- AI Recommendations centre: categorised alerts, each with the issue, affected medicine and facility, the reason, the suggested action and the expected effect, plus supporting data.
- Transfer review with feasibility checks and an approval workflow (confirmation dialog, audit trail).
- CSV exports, sortable tables, search, filters, pagination, accessibility preferences.

## 5. Architecture
Single Python process (standard library only) serving a JSON API and static files, with a SQLite database. The frontend is native ES modules with no build step and no third-party runtime dependencies.
```
medsupply.py          server, engine (analyze), recommendation builder, evaluation, security
index.html            application shell and icon sprite
static/css/app.css    design system
static/js/            api.js, ui.js, charts.js, shared.js, main.js (router, sidebar, auth)
static/js/pages/      one module per page
static/fonts/         self-hosted Sora, Manrope, JetBrains Mono (SIL OFL)
test_medsupply.py     unit, integration and security tests
bench.py              benchmark on the full synthetic dataset
```

## 6. Technology stack
Python 3.12 (standard library), SQLite (WAL), vanilla JavaScript modules, hand-written SVG charts. Fonts are self-hosted via the Fontsource npm packages.

## 7. AI and methodology (what is actually implemented)
There is **no large language model and no trained neural network**. "AI" here means automated, explainable decision support built from conventional algorithms:
- **Demand rate:** mean of the last 8 weeks of recorded consumption, per facility and medicine.
- **Stockout prediction:** days of cover = stock / daily rate. A line is at risk when cover is below supplier lead time plus 7 days and critical when below the lead time.
- **Surplus:** stock above the lead time plus 30 days of use, plus safety stock.
- **Redistribution:** nearest-first greedy matching. A transfer must arrive before a supplier could deliver, leave at least 14 days of shelf life on arrival, keep the source above its target and safety stock, and not exceed what the destination can use before expiry. Surplus is never allocated twice.
- **Procurement:** order-up-to level (lead time plus 30 days of use, plus safety stock) minus stock on hand, pending transfers and recommended transfers.
- **Expiry:** units beyond expected use before the expiry date.
- **Explanations:** sentences assembled from the calculated values. They cannot state anything the data does not show.
- **Forecast evaluation:** an exponentially weighted average, with its smoothing factor chosen on a validation period and scored on a later test period (chronological split, no leakage).

## 8. Database and data flow
Tables: `facilities`, `medicines`, `inventory` (indexed by medicine), `consumption` (weekly totals, primary key facility/medicine/week), `transfers`, `users`, `audit` (append-only through database triggers). Flow: inventory and consumption -> `analyze()` -> cached recommendations -> API -> pages. The cache is invalidated whenever inventory or a transfer changes.

## 9. Installation and running
Requires Python 3.12 or newer. No packages to install.
```
python medsupply.py          # then open http://127.0.0.1:8000
```
On Windows you can double-click `run.bat`; on Mac or Linux run `sh run.sh`. The first start creates the synthetic dataset and prints the demo password for `admin`, `researcher`, `manager1` and `manager2`.

## 10. Environment variables
See `.env.example`. The server reads real environment variables; it does not load `.env` itself. No secrets are stored in the code.

## 11. Sample demonstration workflow
1. Open the site and use **Explore dashboard**. 2. Choose a stock line in the forecast panel. 3. Open **AI Recommendations** and expand a transfer. 4. Click **Review plan** to see the feasibility checks. 5. **Sign In** as `admin` and click **Approve transfer**. 6. Open **Redistribution** to see it executed, then **Reports** to export CSVs. The **Overview** also contains a worked example (Facility A, B, C and Medicine X, Y, Z) reproduced from the problem statement.

## 12. Testing
```
python -m unittest test_medsupply
python bench.py
```
Last run: Ran 34 tests in 1.164s OK with 94% line coverage of `medsupply.py`. Tests cover the engine (boundaries, zero values, safety stock, shelf life, double allocation), API integration against a real database and server, and security: unauthenticated access, cross-facility access, read-only roles, invalid quantities, SQL injection strings, secret exposure, impossible AI transfers, unauthorised approval, immutable audit log, CSRF header, path traversal, rate limiting, sign-up restrictions and CSV formula injection. The frontend was exercised in headless Chromium (all nine pages, sign-in, a transfer approval, mobile layout); those browser checks are manual scripts and are not part of the automated suite.

## 13. Security
Passwords hashed with scrypt; HttpOnly SameSite=Strict session cookies (Secure when `MS_PROD=1`); role checks on the server for every route; managers are confined to their own facility (cross-facility requests return 404 or 403); parameterised SQL only; input validation; login, sign-up and global rate limits; custom-header CSRF check; strict Content-Security-Policy with no inline scripts; generic error messages; append-only audit log with no passwords or tokens; AI recommendations are re-validated by the server before a transfer can be proposed, and nothing executes without a human approval. Public visitors get a read-only session. Self-service sign-up only creates read-only accounts.

## 14. Accessibility
Skip link, semantic landmarks, labelled form fields, visible focus, keyboard-operable charts (arrow keys) with a data table for every chart, status never shown by colour alone, live status announcements, native dialogs, reduced-motion, high-contrast and text-size preferences, responsive layout down to 390 px. Automated and manual WCAG 2.2 AA audits have **not** been run, so no compliance claim is made.

## 15. Screenshots
![Predictions](docs/screenshots/03-predictions.png)
![AI Recommendations](docs/screenshots/04-recommendations.png)
![Redistribution](docs/screenshots/05-redistribution.png)
![Expiry](docs/screenshots/06-expiry.png)
![Mobile](docs/screenshots/07-mobile.png)

## 16. Measured results (synthetic data, one machine)
Full dataset: 497 generic plus 3 example facilities, 100 medicines, 104 weeks of weekly consumption (414440 rows).
- Recommendations, first calculation: 25.0 ms. Cached retrieval p95: 0.9 ms.
- Inventory search at 16 concurrent requests: p95 18.8 ms, 318 requests per second, no errors. Peak memory 80 MB.
- Forecast on a held-out 13-week test period (306 stock lines): MAE 30.13 units per week against 32.81 for a last-week baseline; weighted error 15.9%. Stockout detection (simulated stock, 4-week horizon): precision 0.715, recall 0.977, F1 0.826.
These are simulated results. They say nothing about real-world benefit.

## 17. Known limitations
- All data is synthetic. Consumption is weekly, with no daily detail and no supply disruptions.
- One batch per stock line, so batch-level expiry is not modelled. Medicine categories do not exist in the data.
- The forecast ignores seasonality. Transport is modelled as distance only.
- SQLite is not encrypted at rest. Sessions and rate limits are held in memory (single process).
- Recommendations are recalculated in full when inventory changes, not selectively.
- No photography is included; the hero uses a live visualisation of the transfer network.
- No WCAG audit, no automated browser tests, no dependency scan (there are no third-party runtime dependencies).
- The map uses synthetic coordinates, not real geography.

## 18. Future improvements
Daily consumption and seasonal forecasting, batch tracking, real transport networks, email approval notifications, an encrypted database, automated browser and accessibility tests, selective recalculation.

## 19. Contributors and acknowledgements
Add your team here. Fonts: Sora, Manrope and JetBrains Mono (SIL Open Font Licence) via Fontsource.

## 20. Licence
No licence has been selected. Add a LICENSE file before publishing if you want others to reuse the code.
