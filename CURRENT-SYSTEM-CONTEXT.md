# SmartStock AI — Buong context ng kasalukuyang system

**Para sa teammate na magpapatuloy sa project.** Ito ang pinag-isang context ng SmartStock AI mula sa mga napag-usapan at ginawa sa project. Ang basehan ay ang source ng mismong published build at ang huling na-verify na Render release noong **4 December 2026**.

- [Public GitHub repo, buong code na nababasa kada file](https://github.com/Johmiere/smartstock-browser-demo)
- [Published SmartStock AI](https://smartstock-browser-demo.onrender.com/)
- [Eksaktong code revision na live — 3f72b43](https://github.com/Johmiere/smartstock-browser-demo/commit/3f72b433d13591c7f4e724db63059b3acfa3dedc)
- [Exact live source ZIP](https://github.com/Johmiere/smartstock-browser-demo/raw/3f72b433d13591c7f4e724db63059b3acfa3dedc/smartstock-demo.zip)
- [Quick setup README](https://github.com/Johmiere/smartstock-browser-demo#smartstock-ai---team-handoff)

Ang 121 source files na nakabukas bilang folders sa public repo ay galing sa live release ZIP. Ang sumunod na GitHub changes ay paglalagay ng documentation at ng parehong source bilang normal na files. Ang public archive ay may synthetic data. Private sa host ang running database, actual accounts, at secrets.

## Consultation UI update

Dashboard places stockouts, expiry, and reorder review before general metrics. Sales bars use teal and violet. Product Decisions and the Stock Alerts detail views open in centered modals. Alert filters combine product category with four calendar selling seasons derived from the product's existing selling months. Year-round items have a separate filter. Ask AI opens in a modal with Store data and System guide modes. The guide retrieves SmartStock workflow references, and the store mode uses scoped records.

## 1. Layunin at pangunahing daloy

SmartStock AI ay inventory at point-of-sale (POS) web app para sa grocery. Ang problema ay sabay na kailangang alam ang physical stock, mga nabenta, expiry kada batch, at kailan bibili ulit ng stock. Nagsisimula sa account at store, tapos catalog at stock. Sa checkout ay sabay na naiitatala ang benta at nababawasan ang stock. Sa mga susunod na araw, ginagamit ang records para sa alerts, forecasts, at purchase recommendations. Sa Owner pa rin ang desisyon sa pag-order.

Halimbawa, may 3 yogurt na malapit ang expiry at 10 na mas matagal pa. Sa sale na 5, gumagamit ang checkout ng 3 mula sa unang valid batch at 2 mula sa kasunod. Makikita ang receipt sa Sales Transactions at ang bawas sa Stock History. Sa Stock Alerts, titingnan kung may natitirang batch na kailangan pang ibenta muna. Kapag mababa na ang sellable stock, bubuksan ng Owner ang Suggested Purchase Orders para makita ang estimate at dahilan.

## 2. Lahat ng pangunahing screen

| Screen / feature | Gawain at logic sa current system |
| --- | --- |
| **Sign in / Create account** | Public signup ay para sa bagong store na may sariling Owner. Chine-check ang name, email format at uniqueness, password confirmation, at store details. Walang SMS verification sa current form. Sa login, binabasa ang password hash at gumagawa ng session. May password visibility toggle at logout. |
| **Dashboard** | May weekly sales activity, transaction count, product count, stock summary, at mga product na kailangang suriin. Magkaiba ang receipt count, units sold, at peso sales. |
| **Daily Digest** | Mga dapat unahin gaya ng out-of-stock, expiry, reorder, at stock discrepancies. May 7-day sales view, 28-day net sales at gross profit para sa Owner, at synthetic store walkthrough. May what-if at modeled peso impact, na naka-base sa simulation assumptions. |
| **Product Maintenance** | Search, filters at pagination. Sa Add product, ilagay ang barcode/SKU, pangalan, category, unit, presyo, cost, at opening stock. Scanner puwedeng mag-fill ng code. Sa Adjust stock, Increase para sa delivery o approved addition at Decrease para sa damage o correction. I-record ang batch expiry at dahilan. May edit, stock at forecast evidence, at product CSV preview/confirm. Ang projected price ay planning value. Current price ang ginagamit sa checkout at ang lumang receipt ay may sariling saved price. |
| **Stock History** | Current stock at gate ng traceability. Makikita ang dating bilang, movement, bagong bilang, petsa, record at reason kung available. I-filter para maitapat sa actual na shelf count. |
| **Sales Transactions / POS** | Gumamit ng registered barcode na tina-type ng scanner app o keyboard-style scanner, o manual lookup. I-review ang cart, quantity, price at discount bago Complete sale. Chine-check ng server ang sellable quantities. FEFO ang batch allocation para sa valid dated stock. Sine-save ang receipt, sale lines at stock movements bilang magkakaugnay na transaction. May checkout reference para sa safe retry ng parehong request. Tingnan ang Sales history pagkatapos ng timeout bago mag-encode ulit. |
| **Stock Alerts** | Dito pinagsama ang low stock, off-season review, exact batch expiry, at Product Movers. Ang sellable stock ay puwedeng mas mababa sa on-hand stock dahil sa expired units. Sa Expiry Tracker, makikita ang exact saved date at remaining units kada batch. I-verify sa physical label kapag kulang ang date. |
| **Product Movers** | Sa modal, buksan ang Fast o Slow at Why this classification?. Gumagamit ng 30-day quantity, velocity, category rank, at stock cover. Huling 7 days laban sa naunang 7 ang short trend. Fast ay halos top 20% sa eligible category. Slow ay bottom 30% na may higit 60 days na stock cover. Ties, konting peers, bagong items at off-season ay may sariling handling. May hiwalay ring legacy 28-day zero-sales review para sa eligible stocked items. |
| **Suggested Purchase Orders** | Worksheet ng stock, supplier, lead time, forecast at proposed order. Estimate ng demand habang naghihintay + safety stock ang basehan ng target, na ikinukumpara rin sa configured threshold. Suggested quantity ay target bawas sellable stock, na may minimum na zero. Seasonal items ay may sariling order-window logic. Puwedeng gumawa ng eligible drafts, i-review ang Why?, at mag-approve, edit o reject. Low confidence ay kailangan ng individual review. Dumadagdag ang stock kapag na-record ang actual delivery. |
| **Reports & AI** | 28-day vs previous 28-day comparison, daily/weekly trend, gross profit at loss-product view, forecast evaluation, seasonal evidence, Grocery data CSV import at AI availability. Net sales ay benta pagkatapos ng discounts. Gross profit ay net sales bawas recorded unit cost ng mga nabenta. Kulang ang profit evidence kapag may missing cost. |
| **Grocery data** | Historical CSV ay gumagamit ng date, barcode at qty_sold, at stable source_line_id kung overlapping ang exports. I-preview bago i-confirm. May import history, source label, covered dates at checksum. Dapat registered ang barcode. Ang historical quantity import ay para sa analysis, at ang actual POS receipt ang basehan ng priced sales at stock movements. |
| **User Management** | Owner-only view ng existing accounts. Nandoon ang edit, reset password at remove access controls. Inalis ang Add user at Account activity sections sa UI. May internal account action records pa rin. Ang public Create account ay gumagawa ng bagong store at hindi nagdadagdag ng Clerk sa existing store. |
| **Floating Ask AI** | May iisang floating entry point, na may suggested questions at source links kapag available. Nagbabasa ito ng allowed store data o system guide. Puwedeng magtanong tungkol sa benta, expiry, stock movements, movers, forecasts, reorder at workflows. Read-only ang assistant. Gamitin ang exact product o date kapag kulang ang tanong. |

Ang app pages ay nasa responsive HTML/CSS/JS shell, may light/dark mode, navigation loader, at English labels. Ang reference sa ibang inventory apps ay design inspiration. Sa demo walkthrough, gamitin ang labels na aktuwal na nasa current UI.

## 3. Forecasts, seasonality, confidence at AI

- **Live forecasting.** May 28-day moving-average forecast at branch-category fallback. Ginagawang time series ang benta kada SKU at store. Kapag kulang ang sariling history, maaaring gumamit ng comparable category data. I-check ang actual method label. Ang calendar marker ay reference sa date. Ang P10, P50 at P90 ay ipinapakita kung may valid quantiles. Point estimate lang ang available sa ilang methods.
- **Seasonal handling.** May configured selling months at review ng comparable prior seasons. Ang mababang benta sa labas ng season ay puwedeng inaasahan. Halimbawa, puwedeng mahina ang holiday product sa June kahit malakas tuwing December. Isama ang susunod na selling window at lead time bago mag-order.
- **Stockouts at missing data.** Ang recorded sales ay naapektuhan ng availability. Zero sales ay puwedeng zero demand, walang stock, o missing records. Gumamit ng sapat na history, stock availability, at wastong source label sa pag-interpret.
- **Confidence.** Sinusuri ang unang pitong forecast days, relative lapad ng P10–P90 band kumpara sa P50, history length, at zero-sales share. High ang width hanggang 0.5, history mula 90 days, zero share hanggang 25%. Medium ang width hanggang 1.0, history mula 30 days, zero share hanggang 50%. Kapag kulang ang valid data o band, Low ang review signal. Ang mga threshold ay nasa config. Ang badge ay guide sa manual review.
- **Evaluation.** Sa holdout, buuin ang estimate sa mas lumang data, tapos ikumpara sa actual na susunod na period. MAE ang average na layo sa units. WAPE ang total absolute error na hinati sa actual units. Kapag zero ang total actual, undefined ang WAPE. May baseline comparisons, calibration script, ABC–XYZ profiling, at synthetic what-if simulation. Ang simulation ay hiwalay sa measured forecast accuracy at sa tunay na savings ng store.
- **Ask AI at RAG concept.** Ang figures ay kinukuha sa structured store-scoped lookups. Ang instructions ay mula sa workflow guide. Iyan ang gawing paliwanag sa panel kung saan galing ang sagot. May allowed tools at sources. Kapag walang enough information, gumamit ng mas specific na tanong at i-cross-check ang source.
- **Chronos at Groq.** Optional ang Chronos-Bolt at Groq. Inactive ang dalawa sa huling verified Render demo. Ang Chronos ay nangangailangan ng model files at compatible runtime. Ang Groq ay nangangailangan ng authorization at sariling settings. Local assistant ang kasalukuyang active. Iwasang mag-claim na ginagamit ang mga provider hanggang makita sa runtime status.

## 4. Security, access at testing

Sa hosted version, ang HTTPS ang nag-e-encrypt ng browser traffic at may HSTS. Ang passwords ay salted bcrypt hashes. May signed session cookie, secure settings para sa hosted mode, CSRF checks sa pagbabago, rate limits sa login/signup, input validation at parameterized database queries. Gumagamit ang backend ng account role at store ID para limitahan ang data. Ang User Management at purchase-order approvals ay may Owner checks. Encryption ng traffic, password hashes, at disk encryption ay magkakaibang controls. Ang public package ay walang live database o API keys. Sa production, kailangan ng hiwalay na proof para sa at-rest encryption at encrypted backups.

Practical validation sa sample environment:

1. Buksan ang protected page na naka-logout. Dapat hingan ng sign-in.
2. Gamit ang Clerk, subukan ang Owner-only action at tingnan ang expected denial.
3. Sa Store A maglagay ng distinct product. Sa Store B i-check ang catalog, reports, movements, orders at Ask AI. Dapat sariling store ang accessible.
4. Sa test copy, i-check ang invalid input, nawawalang CSRF token, login limits, at cookie/HTTPS settings.
5. I-check na hindi nadodoble ang isang sale sa retry at hindi nawawala ang stock o records sa partial failure.
6. Itala ang expected, actual result at revision. Iwasang ilagay ang passwords, cookies at private records sa screenshots.

Ang checklist ay steps para sa teammate. Dapat malinaw kung alin ang talagang ni-run at alin ang gagawin pa bago mag-claim ng production readiness.

## 5. Hosting, outage at recovery

- **Render.** Public ang browser demo at gumagana kahit patay ang PC ng group. Kailangan ng working internet papuntang host. Ang Render Free ay maaaring mag-cold start at mag-reset ng local SQLite sa idle, restart o deploy. Bumabalik ang synthetic fixtures, pero puwedeng mawala ang manual account, sales at edits. Sa production, gumamit ng persistent storage at tested backup/restore para sa real records.
- **Local trial.** Python app sa localhost at sariling disposable SQLite. Kung naka-on ang PC at running ang server at local DB, puwedeng magamit locally kahit down ang WAN. Hiwalay ang local at cloud records. Walang live automatic offline sync sa current build.
- **Manual fallback.** Gumamit ng sequential receipt numbers. I-record ang date/time, SKU, quantity, selling price, discount, payment at cashier. Itala ang last confirmed digital receipt. Pagbalik, hanapin muna ang existing receipts at i-enter lang ang kulang. I-reconcile ang cash, stock at receipts. Ang simpleng import ng historical CSV ay may ibang purpose kaysa sa checkout replay.
- **Recovery.** I-check muna ang connection, app health, database at logs. Sa Render, tingnan ang Events at Logs. Kung broken release, gumamit ng working revision at suriin nang hiwalay ang database recovery. Sa real deployment, mag-backup sa hiwalay na lugar at mag-test ng restore bago kailanganin.

## 6. Ano ang naiiba sa mga naunang napag-usapan?

- Ang live app sa Render ang reference. Ang 8005 ay local synthetic trial. Ang dating 8009, temporary links at APK options ay hindi ang kasalukuyang published app.
- Ang SMS OTP ay inalis sa public signup. May Create account ulit para sa sariling store.
- Ang Add user at Account activity UI ay inalis. Ang existing-account controls ay nandoon pa.
- Floating Ask AI ang target entry point. Local assistant ang live provider. Optional ang Groq at Chronos.
- Ang scanner app o keyboard-style scanner ang checkout walkthrough. May scanner-related code sa source archive, kaya i-check ang aktuwal na controls at hardware bago mangako ng camera support.
- May demo history na synthetic, kabilang ang 20,147 historical CSV rows. Sa consultation release startup, na-log ang 9 bagong sample receipts, 405 current-period sale lines, 32 product entries sa reorder worksheet at 20 pending drafts. Snapshot iyon ng startup verification. May posibilidad magbago ang counts sa demo.
- Ang chart/loader/theme ideas at ibang UI experiments mula sa mga lumang turn ay nagbago sa paglipas ng project. Ang files at UI ng pinned live revision ang basehan kapag may magkasalungat na lumang screenshot o instruction.

## 7. Saan sa code at paano simulan

| File / folder | Gamit |
| --- | --- |
| `app/main.py` | API routes, registration, login, catalog, stock, POS, summary, model status at assistant entry point |
| `app/security.py`, `app/database.py`, `app/core.py` | Passwords, sessions at permission helpers, database connection, environment settings |
| `app/static/` | HTML pages, JS at CSS. `js/app.js` ang shared UI flows. May hiwalay na reorder, assistant, reports at inventory scripts. |
| `app/services/` | Forecasts, expiry, movers, seasonal, imports, checkout-supporting logic, reporting, account administration, confidence at assistant lookups |
| `app/config/confidence_indicator.json` | Forecast confidence thresholds |
| `scripts/run_reorder_trial.py` | Local loopback trial sa port 8005, sariling seed records at test identities |
| `scripts/consultation_demo.py` at `demo-sales.csv` | Synthetic consultation records at imported sales history |
| `scripts/` | Tests, sample generators, verification at forecast calibration |
| `Dockerfile`, `smartstock-demo.zip`, `serve.py` | Render build at startup. Docker extracts the ZIP at build time, then runs the server. |

**Local setup.** Gamitin ang Python 3.12 na katulad ng Docker runtime. Mula sa folder na may requirements.txt:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
$env:ENABLE_ADAPTIVE_NAVIGATION = "true"
$env:ENABLE_CONFIDENCE_INDICATOR = "true"
$env:ENABLE_MOVERS = "true"
$env:ENABLE_EXPIRY_VIEW = "true"
.\.venv\Scripts\python.exe -m scripts.run_reorder_trial --port 8005
```

Buksan ang [local trial](http://127.0.0.1:8005/). Nasa `scripts/run_reorder_trial.py` ang synthetic trial account definitions. Iba ang login at records sa Render. For teammate edits, gumamit ng fork o branch at PR. Kapag ide-deploy ang pagbabago, i-update rin ang release ZIP dahil iyon ang binubuksan ng Dockerfile. I-verify ang commit sa Render Events bago sabihing live na ang change.

## 8. Demo at mga susunod na gawain

**Demo order.** Sign in → Dashboard / Daily Digest → hanap product sa Product Maintenance → sample checkout → resibo at Stock History → exact expiry at mover evidence → suggested draft at Why? → 28-day report → Ask AI at source link.

**Kapag tinanong “kaya ba sa isang query?”** Kayang mag-compute ng query ng summary. Ang value ng app ay magkakaugnay ang validated checkout, batch deduction, stock and audit records, forecast evidence, role checks, at decision ng manager. Ipakita ang parehong product mula sa checkout hanggang purchase suggestion.

**Para sa teammate na magtutuloy.** Simulan sa local smoke test. I-verify ang core workflows at store isolation. Gumamit lang ng authorized customer-free data kung gagawa ng real-store study. I-check ang forecast on held-out dates, stockout effects at data gaps. I-document ang changes, setup, regression test, at release na na-verify. Kapag kailangang mapanatili ang data pagkatapos ng reboot, unahin ang persistent database at tested restore. Kung kailangan ang offline sync, planuhin ang receipt IDs, deduplication at conflict resolution bilang hiwalay na feature.

