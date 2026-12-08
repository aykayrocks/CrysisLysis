# Legacy frontend: feature inventory and parity checklist

The vanilla frontend (`index.html`, `static/css/app.css`, `static/js/**`) is the behavioural reference for the React migration. Screenshots of each item are in `docs/baseline/screenshots/` (numbered in the order below). Each page in the React app must be ticked off against this list before the legacy page is retired.

## Application shell (`main.js`, `index.html`)
- Hash routes: `#/overview`, `#/predictions`, `#/recommendations`, `#/redistribution`, `#/procurement`, `#/expiry`, `#/inventory`, `#/reports`, `#/settings`. Unknown or empty hash shows Overview.
- Document title `<Page> | CrysisLysis`; `aria-current="page"` on the active sidebar link; skip-to-content link.
- Persistent sidebar with nine items in a fixed order and Sign In / Sign Up at the bottom. Collapse and expand (persisted), mobile drawer with scrim, Escape closes it.
- Focus moves to the page heading after navigation (not on first load). Loading skeleton during navigation. Inline error text if a page fails. Fallback message if the script cannot run. Toast and live region (`role=status`) for feedback, cleared after 6 s.

## Authentication UI
- `GET /api/session` on load (visitor session in `readonly` mode). Sign In and Sign Up open a native dialog with labelled fields and an error region; sign-up explains that accounts are read-only. Signed-in state shows username and role plus Sign out, which restores a visitor session. Route re-renders after any auth change.

## Overview (screenshots 01 to 03)
- Hero: eyebrow, headline, lead text, Explore dashboard (smooth scroll, respects reduced motion, moves focus), See how it works (dialog with live numbers), transfer-network visual (transfer participants plus a sample of other facilities), scroll cue, Aurora background that pauses off screen.
- Dashboard: four animated metrics; forecast panel with a selector of the 25 most urgent lines (defaults to the largest stock), line chart with tooltips, arrow-key reading, supplier-delivery and stockout markers, data table alternative, facts and risk badge; AI recommendations panel (one per category plus total count link); facility map (click or Enter selects, info box, legend); redistribution plan for the top transfer with feasibility checks and an Approve control; inventory and expiry table (six rows, sortable) with links; expected impact (purchasing avoided %, waste, transfers, F1 loaded asynchronously) tagged Simulated.

## Predictions (04)
- Server-side search by medicine or facility, client filter by risk (all, critical, at risk), client sort (soonest, longest lead time, lowest stock), paged list with status badges. Detail: forecast view, cover versus lead-time meters, 12-week consumption bar chart, explanation and suggested action, methodology disclosure.

## AI Recommendations (05, 12, 14)
- Tabs with live counts (All, Stockout alerts, Redistribution, Procurement, Expiry). Each card: severity badge, title, issue; expandable five blocks (issue, affected, why, suggested action, expected effect) plus supporting data. Actions: View details, View forecast (stockout), Review plan (dialog with transfer plan), Approve transfer (confirmation dialog, propose then approve, disabled with an explanation when not permitted).

## Redistribution (06)
- Network map with facility selection filtering the transfer list and a Show all control; transfer proposal panel (source and destination boxes, quantities after transfer, four feasibility checks); sortable paged transfer table with Review; approval workflow table (Awaiting approval or Executed, Approve with confirmation).

## Procurement (07), Expiry (08)
- Procurement: three metrics, bar chart of the largest orders, sortable paged table with demand, on hand, incoming, order, urgency badge and a Why disclosure.
- Expiry: three metrics, bar chart of expiry buckets, sortable paged table with suggested actions. One batch per stock line.

## Inventory (09)
- Search by medicine name, sortable table with status badge (Low, Adequate, Expiring), paging, and for admin and manager an inline quantity field with Save (validated, audited, refreshes predictions).

## Reports (10) and Settings (11)
- Reports: five CSV downloads (stockout, redistribution, expiry, procurement, evaluation) plus performance panel and assumptions note.
- Settings: motion, text size, contrast and sidebar preferences stored in `localStorage` key `cl-prefs`; profile and role description.

## Shared behaviour and design system
- Tokens, three self-hosted variable fonts, reduced motion (system and preference), high contrast, text scaling, breakpoints at 70rem and 56rem, scroll reveals, count-up animation, chart data tables, visible focus, status never shown by colour alone (screenshots 15 to 18 for sidebar and mobile).
- Constraints to carry over: strict CSP (no inline script), no remote assets, all fetches same-origin with `X-Requested-With: ms`.

## Backend features without a UI page today
- `GET /api/example` (worked example Facility A/B/C and Medicine X/Y/Z): its page was dropped in the redesign and should be restored in the React app.
- `GET /api/audit` and `GET /api/metrics` (admin): no UI. `GET /api/me`: superseded by `/api/session`.
