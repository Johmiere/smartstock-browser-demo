"""Grounded help for SmartStock workflows."""

import re

from app.services.assistant_records import reply


TOPICS = (
    ("Products", r"add.*(product|item|produkto)|register.*barcode|product maintenance", "Open Products → Add Product. Enter the barcode, name, unit, and selling price, then save."),
    ("Adjust Stock", r"adjust stock|add stock|reduce stock|magbawas.*stock|magdagdag.*stock", "Open Products → Adjust Stock. Choose the product, action, and quantity. Record a reason for reductions and the expiry date for incoming stock when applicable."),
    ("Sales", r"checkout|scanner|\bpos\b|record.*sale|magbenta", "Open Sales. Scan or enter a registered barcode, review the cart, then complete the sale. Register unknown barcodes in Products first."),
    ("Sales History", r"sales history|past transaction|nakaraang benta", "Open Sales History and filter by date and sale type to see previous transactions."),
    ("Stock History", r"stock history|stock movement|galaw ng stock", "Use Stock History to see when stock changed, why it changed, and who recorded it."),
    ("Dashboard and Daily Digest", r"dashboard|daily digest|gagawin.*ngayon", "Dashboard summarizes sales and stock. Daily Digest lists actions to review first, such as stockouts and expiry checks."),
    ("Low Stock Alerts", r"alerts?|low stock|reorder level", "Low Stock Alerts flags products against their reorder levels. Check sellable stock, expiry, and seasonal demand before reordering."),
    ("Suggested Purchase Orders", r"purchase orders?|suggested drafts?|approve.*draft|supplier", "Assign a supplier if needed, then select Create suggested drafts. Use Why? to review demand and lead time. Approve after reviewing the quantity. Record the actual delivery separately in Adjust Stock."),
    ("Grocery Data", r"\bcsv\b|import.*(sales|history)|historical sales", "In Reports & AI → Grocery data, download the template, enter date, barcode, and qty_sold, then preview before importing. Use stable source_line_id values for overlapping exports."),
    ("Reports & AI", r"gross profit|net sales|sales reports?|\bcogs\b|puhunan|kita", "In Reports & AI, compare sales and gross profit across periods. Gross profit subtracts recorded cost of goods sold from sales after discounts."),
    ("Forecasts", r"forecast|chronos|confidence|p10|p50|p90|wape|\bmae\b", "Forecasts estimate future sales from sales history. P50 is the median estimate, and P10–P90 is the forecast range when available. Confidence also considers history length and zero-sales days. Review low-confidence drafts manually."),
    ("Seasonal Products", r"off.season|seasonal|dead stock|seasonality", "Off-season means the product is outside its configured selling months. Low off-season sales alone do not show that it is obsolete. Compare prior seasons and check expiry before reordering."),
    ("User Management", r"user management|manage.*account|(?:create|add).*?(?:staff account|clerk|user)|reset.*password|staff access", "Use Create account on the sign-in page to open a new store. It does not join an existing store. In User Management, the Owner can review existing store accounts, edit access, and reset an account password. A temporary password must be changed on the next sign-in."),
    ("Expiry Tracker", r"expiry tracker|expir(?:y|ation)|near.expiry|fefo|batch", "Open Low Stock Alerts → Expiry Tracker to see exact dates and quantities per batch. During checkout, batches with the earliest valid expiry are used first. Separate expired stock before marking it out of inventory."),
    ("Product Movers", r"product movers|fast[ -]moving|slow[ -]moving|no recent sales|walang galaw", "Open Low Stock Alerts → Product Movers. Fast movers have high sales velocity within their category. Slow movers have low category velocity and more days of stock cover than the configured cutoff. No recent sales is listed separately. Open Why this classification? to see the counts and cutoffs."),
    ("Forecast evaluation", r"backtest|regression|forecast evaluation|forecast accuracy|evaluate forecasts?|rmse", "In Reports & AI, select a product and compare forecast methods on held-out sales history. Lower MAE and WAPE indicate smaller errors on that test period. An unavailable metric means the data or model could not support it."),
    ("Confidence review", r"low confidence|confidence badge|calibration", "Open a recommendation’s explanation to check the forecast range, history length, and zero-sales days. Low confidence requires a manual review in the purchase workflow."),
    ("Account setup", r"sign up|new store|create.*owner account|register.*store", "From sign-in, choose Create account to register a new demo store and its Owner. Public signup opens a separate store. Existing accounts are managed by an Owner in User Management."),
)

OVERVIEW = (
    "SmartStock connects Products and barcode checkout to Stock History, Reports & AI, and Suggested Purchase Orders. "
    "It tracks expiry per batch, shows the evidence behind movement labels and purchase suggestions, and distinguishes seasonal demand from slow stock. "
    "Start with Daily Digest for current priorities, or name a product or SKU for live store information."
)
TOPIC_SOURCES = {
    "Products": "products", "Adjust Stock": "products", "Sales": "sales", "Sales History": "sales",
    "Stock History": "movements", "Dashboard and Daily Digest": "digest", "Low Stock Alerts": "alerts",
    "Suggested Purchase Orders": "orders", "Grocery Data": "reports", "Reports & AI": "reports",
    "Forecasts": "reports", "Seasonal Products": "products", "User Management": "users",
    "Expiry Tracker": "alerts", "Product Movers": "alerts", "Forecast evaluation": "reports",
    "Confidence review": "orders", "Account setup": "dashboard",
}


def workflow_guide(question: str, *, owner=False) -> dict | None:
    query = question.casefold()
    if re.search(r"\b(how many|how much|ilan|magkano|which products|aling produkto)\b", query):
        return None
    matches = [(title, answer) for title, pattern, answer in TOPICS if re.search(pattern, query)]
    if not matches and not re.search(r"smart\s*stock|system overview|how the system works|how does the system work|whole system|buong system|para saan|features|what can you|unique|different.*systems", query):
        return None
    if re.search(r"\b(backtest|forecast evaluation|forecast accuracy|evaluate forecasts?|rmse)\b", query):
        matches.sort(key=lambda match: match[0] != "Forecast evaluation")
    if "expiry tracker" in query or "product movers" in query:
        matches.sort(key=lambda match: match[0] not in {"Expiry Tracker", "Product Movers"})
    selected = matches[:3]
    sources = list(dict.fromkeys(TOPIC_SOURCES[title] for title, _ in selected if title in TOPIC_SOURCES))
    if not owner:
        sources = [source for source in sources if source not in {"orders", "reports", "users"}]
    answer = "\n\n".join(f"{title}\n{body}" for title, body in selected) if selected else OVERVIEW
    return reply(answer, "workflow_guide", *(sources or ["dashboard"]), topics=[title for title, _ in selected])
