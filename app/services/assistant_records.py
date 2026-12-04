"""Store-scoped read-only queries and evidence for the assistant.

Only named operations below read records. Questions never become SQL.
"""

from datetime import date, timedelta
import re

from sqlalchemy import text


SOURCES = {
    "dashboard": ("Dashboard", "/dashboard.html"),
    "products": ("Product Maintenance", "/products.html"),
    "movements": ("Stock History", "/stock-history.html"),
    "alerts": ("Low Stock Alerts", "/low-stock.html"),
    "sales": ("Sales & Sales History", "/sales.html"),
    "reports": ("Reports & AI", "/reports.html"),
    "orders": ("Suggested Purchase Orders", "/reorder.html"),
    "digest": ("Daily Digest", "/daily-digest.html"),
    "users": ("User Management", "/users.html"),
}


def reply(answer, tool, *sources, **evidence):
    return {
        "answer": answer, "provider": "local",
        "data_used": {"tool": tool, **evidence},
        "sources": [{"label": SOURCES[key][0], "href": SOURCES[key][1]} for key in sources],
    }


def date_window(question, today, default_days=1):
    dates = re.findall(r"\b\d{4}-\d{2}-\d{2}\b", question)
    if dates:
        try:
            start, end = date.fromisoformat(dates[0]), date.fromisoformat(dates[-1])
        except ValueError as error:
            raise ValueError("Use a valid date in YYYY-MM-DD format.") from error
        if start > end:
            raise ValueError("Put the earlier date first.")
        if (end - start).days > 365:
            raise ValueError("Choose a date range of up to one year.")
        return start, end
    if re.search(r"\b(yesterday|kahapon)\b", question):
        yesterday = today - timedelta(days=1)
        return yesterday, yesterday
    if re.search(r"\b(this month|ngayong buwan)\b", question):
        return today.replace(day=1), today
    if re.search(r"\b(last month|nakaraang buwan)\b", question):
        end = today.replace(day=1) - timedelta(days=1)
        return end.replace(day=1), end
    if re.search(r"\b(this week|ngayong linggo)\b", question):
        return today - timedelta(days=today.weekday()), today
    if re.search(r"\b(last week|nakaraang linggo)\b", question):
        end = today - timedelta(days=today.weekday() + 1)
        return end - timedelta(days=6), end
    rolling = re.search(r"(?:last|past|nakaraang)\s+(\d+)\s+(?:days?|araw)\b", question)
    if rolling:
        days = int(rolling[1])
        if not 1 <= days <= 366:
            raise ValueError("Choose a range of 1 to 366 days.")
    elif re.search(r"\b(today|daily|ngayon)\b", question):
        days = 1
    elif "weekly" in question:
        days = 7
    elif "monthly" in question:
        days = 30
    else:
        days = default_days
    return today - timedelta(days=days - 1), today


def find_products(question, products):
    exact = [p for p in products if any(
        value and re.search(r"(?<!\w)" + re.escape(str(value).casefold()) + r"(?!\w)", question)
        for value in (p["product_name"], p["product_barcode"])
    )]
    if exact:
        return exact, False
    fragment = re.search(r"\b(?:for|of|ng|about|sku|barcode)\s+([\w][\w .&/-]{1,75})", question)
    if not fragment:
        return [], False
    needle = re.split(r"\s+(?:today|yesterday|this|last|past|next|ngayon|kahapon|over|since)\b", fragment[1])[0].strip(" .")
    if needle in {"today", "yesterday", "ngayon", "kahapon", "sales", "stock", "this store", "my store", "our store"} or re.match(
        r"^(?:next|last|this|past|the next|the last|nakaraang)\b|^\d{4}-\d{2}-\d{2}$", needle
    ):
        return [], False
    if len(needle) < 3:
        return [], False
    partial = [p for p in products if re.search(
        r"(?<!\w)" + re.escape(needle) + r"(?!\w)", p["product_name"].casefold()
    )]
    specific = bool(partial or re.search(r"\b(sku|barcode)\b", question) or re.search(
        r"\b(?:price|stock|forecast|expiry|expiration|sales|benta|reorder)\s+(?:for|of|ng|about)\s+", question
    ))
    return partial, specific


def sales_answer(question, user, db, today, product=None):
    profit = bool(re.search(r"\b(gross profit|profit|kita|margin|cogs)\b", question))
    references = ("sales", "reports") if user["users_role"] == "owner" else ("sales",)
    if profit and user["users_role"] != "owner":
        return reply("Gross profit is available to the store Owner in Reports & AI.", "pos_sales_summary")
    try:
        start, end = date_window(question, today, default_days=30 if product else 1)
    except ValueError as error:
        return reply(str(error), "pos_sales_summary", *references)
    history = bool(re.search(r"\b(imported|historical|history|recorded sales)\b", question)) and not profit
    product_id = product["product_id"] if product else None
    record = db.execute(text("""
        SELECT COUNT(DISTINCT sale_transaction_id) AS receipts, COUNT(*) AS lines,
               COALESCE(SUM(sale_quantity), 0) AS units,
               COALESCE(SUM(sale_quantity * sale_unit_price - COALESCE(sale_discount_amount, 0)), 0) AS net,
               COALESCE(SUM(sale_quantity * sale_unit_cost), 0) AS cost,
               COUNT(*) - COUNT(sale_unit_cost) AS missing_cost
        FROM sales WHERE store_id=:store AND sale_date>=:start AND sale_date<:end
        AND (:product IS NULL OR product_id=:product)
        AND (:history = 1 OR sale_transaction_id IS NOT NULL)
    """), {"store": user["store_id"], "start": start, "end": end + timedelta(days=1),
           "product": product_id, "history": int(history)}).mappings().one()
    period = start.isoformat() if start == end else f"{start} to {end}"
    title = "Recorded sales" if history else "POS sales"
    subject = f" for {product['product_name']}" if product else ""
    answer = f"{title}{subject} · {period}\n"
    if history:
        answer += f"{int(record['units']):,} units across {record['lines']:,} sales lines, including imported history."
    elif not record["lines"]:
        answer += "No completed POS sales recorded in this period."
    else:
        answer += f"Net sales: ₱{record['net']:,.2f} · {record['receipts']:,} receipts · {int(record['units']):,} units."
        if profit:
            answer += (" Gross profit is unavailable because some sale lines have no recorded cost."
                       if record["missing_cost"] else f" Gross profit: ₱{record['net'] - record['cost']:,.2f}.")
    return reply(answer, "product_sales_history" if product else "pos_sales_summary", *references)


def expiry_answer(question, db, store, today, product=None):
    only_expired = bool(re.search(r"\b(expired|panis|lagpas)\b", question))
    days_match = re.search(r"(?:next|within|in|loob ng)\s+(\d+)\s+(?:days?|araw)", question)
    days = min(90, int(days_match[1])) if days_match else 30 if "month" in question or "buwan" in question else 7
    dated_only = not bool(product and not only_expired and not days_match and
                          re.search(r"\b(batch(?:es)?|expiry dates?|expiration dates?|expiry|expire)\b", question))
    upper = today if only_expired else today + timedelta(days=days + 1)
    batches = db.execute(text("""
        SELECT p.product_name, b.batch_id, b.expiry_date, b.quantity_remaining
        FROM stock_batch b JOIN product p ON p.product_id=b.product_id AND p.store_id=b.store_id
        WHERE b.store_id=:store AND b.quantity_remaining>0
        AND (:product IS NULL OR b.product_id=:product)
        AND (:dated_only=0 OR (b.expiry_date<:upper AND (:expired=1 OR b.expiry_date>=:today)))
        ORDER BY CASE WHEN b.expiry_date IS NULL THEN 1 ELSE 0 END, b.expiry_date, b.batch_id
        LIMIT 9
    """), {"store": store, "product": product["product_id"] if product else None, "upper": upper,
           "today": today, "dated_only": int(dated_only), "expired": int(only_expired)}).mappings().all()
    title = ("Remaining batches" if not dated_only else "Expired batches" if only_expired
             else f"Batches expiring from {today} through {upper - timedelta(days=1)}")
    if product:
        title += f" for {product['product_name']}"
    if not batches:
        return reply(title + ": no matching stock records.", "expiry_tracker", "alerts")
    lines = []
    for batch in batches[:8]:
        expiry = batch["expiry_date"]
        days_left = (date.fromisoformat(str(expiry)[:10]) - today).days if expiry else None
        timing = ("no expiry date recorded" if days_left is None else
                  "expires today" if days_left == 0 else f"{days_left} days left" if days_left > 0
                  else f"expired {-days_left} days ago")
        prefix = f"{batch['product_name']} · " if not product else ""
        lines.append(f"{prefix}Batch #{batch['batch_id']}: {expiry or 'Undated'} ({timing}), "
                     f"{batch['quantity_remaining']} units")
    if len(batches) > 8:
        lines.append("Open Expiry Tracker to see more batches.")
    return reply(title + "\n" + "\n".join(lines), "expiry_tracker", "alerts")


def movement_answer(question, db, store, today, product=None):
    try:
        start, end = date_window(question, today, default_days=7)
    except ValueError as error:
        return reply(str(error), "recent_stock_movements", "movements")
    additions = bool(re.search(r"\b(added|received|receipts|deliver(?:y|ies)|dumating|nadagdag)\b", question))
    records = db.execute(text("""
        SELECT p.product_name, m.movement_type, m.quantity, m.movement_date
        FROM stock_movement m JOIN product p ON p.product_id=m.product_id AND p.store_id=m.store_id
        WHERE m.store_id=:store AND m.movement_date>=:start AND m.movement_date<:end
        AND (:product IS NULL OR m.product_id=:product)
        AND (:additions=0 OR m.movement_type IN ('add','bulk_import'))
        ORDER BY m.movement_date DESC, m.movement_id DESC LIMIT 9
    """), {"store": store, "start": start, "end": end + timedelta(days=1), "additions": int(additions),
           "product": product["product_id"] if product else None}).mappings().all()
    title = f"{'Stock additions' if additions else 'Stock movements'} · {start} to {end}"
    lines = [f"{str(row['movement_date'])[:10]} · {row['product_name']} · "
             f"{row['movement_type'].replace('_', ' ')} · {row['quantity']} units" for row in records[:8]]
    if len(records) > 8:
        lines.append("Open Stock History to see more records.")
    return reply(title + "\n" + ("\n".join(lines) or "No matching records."), "recent_stock_movements", "movements")


def product_details(item, *, forecast=False, price=False, stock=False):
    unit = item["unit"]
    parts = [f"{item['product_name']} · SKU {item['barcode'] or 'not recorded'}"]
    if price:
        parts.append(f"Selling price: ₱{item['price']:,.2f} per inventory unit.")
    if not price or stock or forecast:
        parts.append(f"{item['sellable_stock']:,} sellable {unit} out of {item['current_stock']:,} on hand."
                     f" {item['sold_last_28_days']:g} units sold in the last 28 completed days.")
    if item["expired_units"]:
        parts.append(f"{item['expired_units']:,} units remain in expired batches.")
    if item["nearest_expiry"]:
        parts.append(f"Nearest recorded batch expiry: {item['nearest_expiry']}.")
    if forecast:
        method = "Chronos-Bolt" if item["forecast_method"] == "chronos-bolt" else "moving-average fallback"
        parts.append(f"30-day estimate: {item['forecast_next_30_days']:g} units using {method} "
                     f"({item['history_days']} calendar days of history). This is an estimate of recorded sales, "
                     "which can understate demand during stockouts.")
        if item["data_status"] != "Enough data":
            parts.append("Sales history is limited. Review the estimate before ordering.")
        if item["forecast_range_available"]:
            parts.append(f"Forecast range through the nearest expiry (a separate horizon): "
                         f"{item['forecast_low']:g}–{item['forecast_high']:g} units.")
    if item["sale_season"] == "off_season":
        season = item["seasonal_evidence"] or {}
        starts = season.get("season_start")
        parts.append(f"Off-season{f' until {starts}' if starts else ''}. "
                     "Low sales outside the selling window do not establish dead stock.")
    if not (price or stock or forecast) and item["suggested_action"]:
        parts.append(item["suggested_action"])
    return reply("\n".join(parts), "product_forecast" if forecast else "product_details", "products", "alerts")
