# Mobile performance notes

- **Code splitting:** charts (recharts), Excel/PDF export (xlsx, jspdf) and the heavy screens (reports, accounts, attendance, admin, migration) load only when opened. Export libraries load when the Download button is pressed.
- **Staged data load:** users, rates, nozzles, settings, transactions, attendance and deliveries load first; the rest (corrections, shifts, dips, readings, reconciliations, expenses, audit) loads in the background. Extra pages of a large table now load 4 at a time.
- **Dashboard:** one memoised pass over the transactions instead of ~40; recomputed only when data or the date filter changes.
- **Expenses:** receipt images are no longer downloaded with the list (fetched when a receipt is opened). Phone photos are shrunk to JPEG in the browser to fit the 300 KB limit.
- **CSS:** 16px fields (no zoom on focus), 44px tap targets, wide tables scroll inside their card with the first column pinned, chart animation off on phones/reduced-motion, off-screen dashboard cards are not laid out until needed, long-cache headers on hashed assets (`vercel.json`).
- No images/fonts exist in the project (logo is inline SVG, system font), so there was nothing to convert or lazy-load there.
