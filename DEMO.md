# Smart Stock AI panel walkthrough

Use a fresh demo store for this walkthrough. The files contain fictional transactions and do not include customer information. Generate them on the day you run the demo so the short expiry dates line up with the dashboard.

```powershell
python scripts/generate_panel_demo.py panel-demo
```

1. Sign in to the demo store as Owner. On Dashboard, open Setup guide. Go to Products and import `products.csv` with the product CSV import. It creates eight products with zero opening stock.
2. From Dashboard, choose Upload stock batches. Check `stock.csv`, make sure the preview names and quantities are correct, then add the batches. The two Pandesal batches use a three-day shelf life. Frozen chicken has a date two days away. The shopping bag is marked No expiry.
3. Choose Upload sales data. Select Authorized grocery POS export, name the source “Synthetic panel demo”, select `sales.csv`, preview it, and import the validated rows. The dates and sales amounts are made for this demo. Imported rows are product totals and do not count as checkout customers or basket pair evidence.
4. In Products, open Fruit cocktail and set the seasonal window to November through December. Add a supplier and delivery lead time through Restock priority before creating a draft. Set purchase costs for the products you use in checkout or bundles so margin and loss can be shown.
5. In Reports, show that bottled water leads the units list and has only two units on hand. In Restock priority, open the reason and proposed quantity. If you approve a draft, show the On order status, then receive it with a date or No expiry. Check Products to confirm the stock increased on receipt.
6. In Stock Alerts, find the short-dated Pandesal and frozen chicken. Show plain rice crackers as a candidate for review because it has stock and no sales in the latest 28 days. Check the No expiry shopping bag against the 90-day rule.
7. Complete a small checkout. Show the receipt, the stock deduction, the increment of one customer, and the amount added to the store goal. Use completed checkouts for a bundle-pair demonstration. Imported product totals cannot establish which items were purchased together.
8. In Reports, open Forecast evaluation for bottled water. Show the actual model status and available test results. Label any metrics generated from these files as synthetic. If Chronos is unavailable, show the active moving-average fallback.

## Reset a provisioned demo store

On a dedicated synthetic SQLite deployment, the administrator can enable reset for one store by marking its database location field exactly `Synthetic panel reset fixture` and setting `SMARTSTOCK_RESET_DEMO_STORE_ID` to that store's ID. Use only a store allocated to sample data. The dashboard button requires an owner, an exact store marker, and the confirmation text `RESET DEMO`. Reset keeps accounts and restores dated demo batches and sales using today's date. The CSV walkthrough and reset are independent starting points.

Without a provisioned reset store, use a fresh demo store and output folder for each full import. The stock import adds to the balance.
