# Smart Stock AI · Capstone revisions

## Chapter 1 · Scope and delimitation

Smart Stock AI is an inventory and point-of-sale prototype for eligible small grocery stores in Barangay Sto. Niño I, City of San Jose del Monte, Bulacan. The study covers stores with access to a computer, a barcode scanner, and staff able to record sales consistently. A newly enrolled store can start with a product catalog, opening stock, and reorder levels. Historical analysis requires usable sales records from the store's POS or transactions captured after setup.

The study excludes large chains, stores without the needed equipment or staff, and stores unable to keep usable sales records during the study period. Operational scope covers product and batch records, stock receiving and removal, checkout, demand estimates, restock review, sales goals, customer visits counted as checkouts, and bundle suggestions from recorded baskets. The system counts each completed checkout as one visit. Repeat visits and checkouts covering multiple shoppers are limitations of that measure.

The study evaluates purchasing support and workflow usability. [VERIFY] Insert the final participating store count, inclusion criteria confirmed during recruitment, and study dates. [VERIFY] Document the computers, scanners, connectivity, and sales-export formats actually available to participants.

## Chapter 2 · Store practices and applicable rules

| Topic | Verified basis and relevance to the prototype |
| --- | --- |
| Stock rotation | FIFO uses the oldest received stock first. FEFO uses the stock with the nearest expiry first. The application gives dated sellable batches priority by expiry. [VERIFY] Confirm how each store rotates undated goods, handles mixed lots, and records manufactured or manufacturer-provided dates. [National Nutrition Council guidance on FIFO](https://nnc.gov.ph/mindanao-region/remember-first-in-first-out/) · [TESDA competency standards, FIFO and FEFO definitions](https://www.tesda.gov.ph/Downloadables/CS/CS-Nipa%20Sap%20By-Products%20Processing%20Level%20II.pdf#page=90) |
| Expired and unsafe food | The Consumer Act treats food past its expiry date as adulterated. The Food Safety Act establishes duties and prohibited conduct concerning unsafe food and recalls. The application protects POS allocation from expired batches and records removals. [VERIFY] Confirm the store's quarantine area, supplier instructions, disposal procedure and documentation, and the applicable local requirements before describing a method as permitted. The disposal categories record the operator's action. [RA 7394, Articles 4 and 23](https://lawphil.net/statutes/repacts/ra1992/ra_7394_1992.html) · [RA 10611](https://lawphil.net/statutes/repacts/ra2013/ra_10611_2013.html) |
| Customer returns and supplier returns | DTI explains repair, replacement, and refund remedies for defective goods and identifies exceptions such as a change of mind. Customer remedies and the supplier's acceptance of returned stock are different business processes. [VERIFY] Record the store's return approval, refund documentation, and separate rules for restocking or isolating returned food. [DTI Fair Trade Enforcement Bureau guidance](https://fairtrade.dti.gov.ph/faq/is-no-return-no-exchange-policy-allowed/) |
| Senior and PWD discounts | RA 9994 and RA 10754 provide the 20% discount and, where applicable, VAT exemption for covered goods and services. JAO 24-02 covers listed basic necessities and prime commodities separately, with a 5% discount, no VAT exemption under that order, and a ₱125 calendar-week discount cap on up to ₱2,500 of qualifying purchases. [VERIFY] Confirm item eligibility, required evidence, local workflow, and the store's tax treatment. The prototype's generic checkout discount control requires item-level eligibility and weekly-limit verification before a compliance claim. [RA 9994, Section 4](https://chief.lawphil.net/statutes/repacts/ra2010/ra_9994_2010.html) · [RA 10754](https://ncda.gov.ph/disability-laws/republic-acts/republic-act-no-10754-an-act-expanding-the-benefits-and-privileges-of-persons-with-disability-pwd/) · [JAO 24-02](https://ncda.gov.ph/2024-revised-rules-on-granting-special-discounts-to-senior-citizens-and-persons-with-disability-on-purchase-of-basic-necessities-and-prime-commodities-joint-administrative-order-no-24-02-series-of-2/) |
| Sales records and privacy | Section 11 of RA 10173 requires transparency, legitimate purpose, and proportionality in processing personal information. Product-level import and checkout-count metrics work without customer names. [VERIFY] Obtain the store's authorized export, agree on data access and retention, and remove or anonymize customer identifiers before supplying the research dataset. [National Privacy Commission, RA 10173](https://privacy.gov.ph/data-privacy-act-/) |

## Chapter 3 · Owner interview checklist

Record the store's answer, the person or role responsible, an anonymized example where available, and a follow-up owner for each unresolved item.

- Which products have printed expiry dates, supplier-provided dates, or a manufacturing date and shelf life? How are bread and frozen goods handled separately?
- How do staff record multiple batches of one SKU? Which batch is sold first? What happens to stock with unclear labels, a broken cold chain, or a passed expiry date?
- Who authorizes removal, supplier return, markdown, and destruction? What evidence is kept and how is purchase cost recorded?
- Which customer returns qualify for replacement or refund? When does a returned product go back to stock, and when is it isolated?
- Which grocery items qualify for senior or PWD benefits? How are eligibility, purchase limits, VAT, and store-funded promotions checked at checkout?
- How does the store set an order quantity, reorder level, and supplier lead time? What evidence would make the owner accept or change a recommendation?
- What POS export is available? Check headers, product codes, date format, missing rows, discounts, and whether there is a stable receipt or line identifier.
- What targets does the store set and how does it count customers? Does one checkout reasonably approximate one customer for its workflow?
- What hardware and connectivity are available, and who can access sales exports, edit costs, approve draft orders, and restore backups?

## Chapter 4 · Evidence to collect

Report the testing environment and dataset provenance beside each result. Label generated demonstration data as synthetic. [VERIFY] Run the forecast evaluation on the authorized partner-store export and record dates, model variant, tested products, and the metrics returned by the system. [VERIFY] Check whether the available paired forecasts meet the sample requirements before reporting significance. [VERIFY] Record actual usability participants, scenarios, timings, and outcomes after running the study. A screenshot checklist or synthetic demonstration provides workflow evidence, while the field study supplies results about participating stores.
