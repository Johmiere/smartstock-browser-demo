"""Build owner product reports from recorded sales and stock."""
from decimal import Decimal, ROUND_HALF_UP


_CATEGORY_NAMES = {
    "drink": "Beverages", "drinks": "Beverages", "beverage": "Beverages", "beverages": "Beverages",
    "pantry": "Pantry", "food": "Pantry", "seasonings": "Condiments", "condiments": "Condiments",
}


def product_review_summary(items: list[dict], days: int) -> dict:
    products = []
    groups = {}
    for item in items:
        label = (item["product_category"] or "").strip() or "Other"
        label = _CATEGORY_NAMES.get(label.casefold(), label)
        group = groups.setdefault(label.casefold(), {
            "category": label, "units": 0, "revenue": Decimal(0), "cost": Decimal(0),
            "missing_price": 0, "missing_cost": 0,
        })
        for field in ("units", "missing_price", "missing_cost"):
            group[field] += int(item[field])
        revenue = Decimal(str(item["revenue"])).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        cost = Decimal(str(item["cost"])).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        group["revenue"] += revenue
        group["cost"] += cost
        units, prior = int(item["units"]), int(item["prior_units"])
        stock = int(item["stock"] or 0)
        products.append({
            "product_id": item["product_id"], "name": item["product_name"], "category": group["category"],
            "units": units, "prior_units": prior, "stock": stock,
            "revenue": None if item["missing_price"] else revenue,
            "cost": None if item["missing_cost"] else cost,
            "gross_profit": None if item["missing_price"] or item["missing_cost"] else revenue - cost,
        })
    for group in groups.values():
        group["gross_profit"] = group["revenue"] - group["cost"]
        if group.pop("missing_price"):
            group["revenue"] = group["gross_profit"] = None
        if group.pop("missing_cost"):
            group["cost"] = group["gross_profit"] = None
    return {"days": days, "products": products, "categories": sorted(groups.values(), key=lambda row: row["category"].casefold())}


def product_action(item: dict, *, no_sales_in_90_days: bool) -> dict:
    """Choose the next step without ordering, discounting, or disposing of stock."""
    if item["expired_units"]:
        action = "dispose"
        reason = f'{item["expired_units"]} expired units are still on hand. Remove those batches from sale.'
    elif item["reorder_paused"]:
        action = "stop_ordering"
        reason = "Suggested orders are paused. Review the product before resuming them."
    elif item["sale_season"] == "off_season":
        action = "restock" if item["low_stock"] else "keep"
        reason = ("The next selling season is close and stock may be short."
                  if action == "restock" else "This item is out of season. Review it before the next selling window.")
    elif item["sellable_stock"] > 0 and no_sales_in_90_days:
        action = "stop_ordering"
        reason = "No sales in 90 days. Check whether the item was available before pausing suggested orders."
    elif item["sellable_stock"] > 0 and item["status"] in {"red", "yellow"}:
        action = "discount_or_bundle"
        reason = item["suggested_action"]
    elif item["low_stock"] and (item["sold_last_28_days"] > 0 or item["reorder_level"] > item["sellable_stock"]):
        action = "restock"
        reason = f'{item["sellable_stock"]} sellable units left. Review how many to order before stock runs out.'
    else:
        action = "keep"
        reason = ("Check the missing batch dates before changing the order."
                  if item["unknown_expiry_units"] else "Keep the current stock and review again as sales come in.")
    return {"action": action, "reason": reason}
