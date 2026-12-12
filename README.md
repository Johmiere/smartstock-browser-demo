# SmartStock AI - Team handoff

SmartStock AI is our grocery inventory and POS project. It connects what comes into the store, what gets sold, what stock remains, and what an owner may need to order next. Start with the live demo, then extract the source locally if you want to change the code.

- [Live demo on Render](https://smartstock-browser-demo.onrender.com/)
- [Archived consultation source](https://github.com/Johmiere/smartstock-browser-demo/blob/3f72b433d13591c7f4e724db63059b3acfa3dedc/smartstock-demo.zip) (click **Download raw file**)
- [Consultation snapshot commit](https://github.com/Johmiere/smartstock-browser-demo/commit/3f72b433d13591c7f4e724db63059b3acfa3dedc)
- [Dockerfile for the consultation snapshot](https://github.com/Johmiere/smartstock-browser-demo/blob/3f72b433d13591c7f4e724db63059b3acfa3dedc/Dockerfile)

The archive contains the Python backend, HTML/CSS/JavaScript frontend, scripts, dependencies list, and synthetic sales CSV. Its SHA-256 is `3D1D4EF51B3FF2BC40657CAAED2E626D07AB3C3CF78F2285811956E541B8E96C`. Live accounts, the running SQLite database, and Render environment values are private to the deployment.

## Consultation UI update

Dashboard places stockouts, expiry, and reorder review before general metrics. Sales bars use teal and violet. Product Decisions and the Stock Alerts detail views open in centered modals. Alert filters combine product category with four calendar selling seasons derived from the product's existing selling months. Year-round items have a separate filter. Ask AI opens in a modal with Store data and System guide modes. The guide retrieves SmartStock workflow references, and the store mode uses scoped records.

## Run a local sample copy

Use Python 3.12 to match the Docker runtime. Extract the archive and open PowerShell in the folder containing `requirements.txt`. The following starts the local synthetic trial on port 8005 without needing the Render account.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
$env:ENABLE_ADAPTIVE_NAVIGATION = "true"
$env:ENABLE_CONFIDENCE_INDICATOR = "true"
$env:ENABLE_MOVERS = "true"
$env:ENABLE_EXPIRY_VIEW = "true"
.\.venv\Scripts\python.exe -m scripts.run_reorder_trial --port 8005
```

Open [the local trial](http://127.0.0.1:8005/). The synthetic owner email and password are defined in `scripts/run_reorder_trial.py` as `EMAILS` and `PASSWORD`. They are for the loopback-only local trial. The trial creates its own SQLite fixture and uses its own sample stores. The hosted public signup and seeded Bayanihan Mart walkthrough use the separate `serve.py` boot flow.

## Run Chronos-Bolt for the defense

Use the local Python environment above so the hosted demo can stay lightweight. In PowerShell, run:

```powershell
.\.venv\Scripts\python.exe -m pip install --index-url https://download.pytorch.org/whl/cpu torch
.\.venv\Scripts\python.exe -m pip install chronos-forecasting scipy
$env:CHRONOS_MODEL = "amazon/chronos-bolt-small"
# If memory is limited, use "amazon/chronos-bolt-tiny" instead.
.\.venv\Scripts\python.exe -m scripts.run_reorder_trial --chronos --port 8005
```

The first launch downloads the model into the Hugging Face cache. Do that ahead of the defense. For an offline repeat, set CHRONOS_MODEL to a downloaded Chronos-Bolt model directory and restart. Both item forecasts and purchase recommendations require at least 28 recorded calendar days and sales on at least two days before using Chronos. Test memory use on the actual defense laptop. The displayed P10–P90 band is per-day model output; adding daily endpoints is not a calibrated interval for the total. Check AI services for a loaded model, then open Forecast evaluation and select a product with at least 35 calendar days of recorded history. The trial data is synthetic. Label those results as synthetic, and evaluate an authorized partner-store export separately before making claims about real-store accuracy.

## How the system fits together

| Area | What it does |
| --- | --- |
| Sign-in and store access | Public Create account opens a new store with its own Owner. Server-side role and store checks restrict records. User Management lists and manages existing accounts. Add user and Account activity were removed from that screen. |
| Dashboard and Daily Digest | Dashboard summarizes recorded activity. The digest shows the urgent issues to investigate, a short sales trend, and owner-only what-if and reporting views. |
| Products and inventory | Register a barcode and product details, set prices and costs, receive or adjust stock, and record expiry per batch. Paginated lists and filters organize larger catalogs. |
| Sales and Stock History | Scan or type a registered barcode, review the cart, and save the sale. The server records the receipt and decreases valid stock. FEFO means the earliest expiry gets sold first. Stock History shows what changed, when, and why. |
| Stock Alerts | Review low stock, out-of-stock cases, and off-season items. The Expiry Tracker shows actual batch dates. The Product Movers modal shows sales velocity, trend, category rank, and stock cover evidence. Off-season does not automatically mean dead stock. |
| Suggested Purchase Orders | Uses sellable stock, forecast lead-time demand, safety stock, supplier, and season evidence. Drafts preserve the inputs for review. Owner chooses what to approve, edit, or reject. Low-confidence suggestions need individual review. Stock increases when the delivery itself is recorded. |
| Reports and imports | Compare net sales and gross profit across 28-day periods. Preview historical sales CSV, match registered SKUs, and use stable source IDs when files overlap. Imported quantities help forecasts. Revenue and profit come from priced POS records. |
| Forecasts and Ask AI | Render currently uses moving-average and branch-category forecast methods, plus a local assistant. The assistant looks up allowed store records or workflow help and can link its source. Chronos-Bolt and Groq are optional and were inactive in the live demo verification. |

## Where to make changes

- Routes and checkout are in `app/main.py`. Database setup is in `app/database.py`, and authentication helpers are in `app/security.py`.
- Frontend pages, scripts, and styles are under `app/static/`.
- Forecasts, ordering, movers, expiry, accounts, imports, and assistant logic live in `app/services/`. Confidence thresholds are in `app/config/confidence_indicator.json`.
- `serve.py` is the Render entry point. The Dockerfile builds from the checked-in app and scripts folders and installs the requirements. `scripts/consultation_demo.py` and the synthetic CSV give the demo store repeatable records.
- `scripts/` includes the local trial, synthetic generators, calibration, and verification helpers. Use a local clone or extracted copy and a development branch for changes.

## What to validate before consultation

1. Sign in to the demo and check Dashboard and Daily Digest. Work through Product Maintenance, a sample POS checkout, and the matching Stock History row.
2. Compare expiry from two batches and open **Why this classification?** for a mover. Show why an off-season product has a different classification.
3. Open a purchase draft and its reasoning. Check the quantity and manual-review behavior. Confirm that approving a draft leaves the stock count alone until receipt.
4. Compare two periods in Reports & AI. Show the actual model label, then ask Ask AI about sales or expiry and match the answer to its source.
5. On a test copy, check logged-out redirects, Owner/Clerk restrictions, isolation between two sample stores, input validation, and session protection. Do not share private data in screenshots.
6. Treat sample data and simulated peso savings as synthetic. Replace them with independently authorized store data and a repeatable validation if the team wants to claim real-store results.

## Hosting, downtime and group workflow

Render serves the published link independently of any group member's PC. This free demo uses temporary SQLite storage. Restart, idle spin-down, or redeploy can reset manual accounts, sales, and edits. Use sample records only. For a real deployment, plan persistent storage, backups, and a tested restore. When checkout is unavailable, number receipts manually and reconcile outstanding sales and stock when the app returns.

Public access lets teammates open and download the code. For code changes, fork and open a pull request. Ask the repository owner for collaborator access if the team wants to push directly. Follow [the collaboration guide](COLLABORATING.md) to review and publish changes. Check Render Events for the actual revision. Keep private setup values in Render settings.

At the consultation snapshot on 4 December 2026, Render showed commit `3f72b43` live. That revision includes the seeded consultation demo, store-scoped Ask AI, and the simplified User Management screen.



