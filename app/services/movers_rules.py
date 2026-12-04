"""Calculate mover metrics and rank comparable items within a category."""
from collections import defaultdict
from datetime import date
from math import ceil

from app.services import movers_config as config
from app.services.classification import product_season


def classify(rows, today: date):
    categories = defaultdict(list)
    items = []
    for row in rows:
        added = row["added"]
        age = (today - date.fromisoformat(str(added)[:10])).days if added else None
        sold, stock = row["sold"], row["stock"]
        item = {
            "id": row["id"], "name": row["name"], "category": row["category"] or "Other",
            "velocity": round(sold / config.SALES_DAYS, 2),
            "trend": "↑" if row["recent"] > row["previous"] else "↓" if row["recent"] < row["previous"] else "→",
            "cover": round(stock * config.SALES_DAYS / sold, 1) if sold else None,
            "evidence": {
                "sales_days": config.SALES_DAYS, "units_sold": int(sold), "stock": int(stock),
                "recent_units": int(row["recent"]), "previous_units": int(row["previous"]),
                "trend_days": config.TREND_DAYS, "fast_percent": round(config.FAST_SHARE * 100),
                "slow_percent": round(config.SLOW_SHARE * 100), "cover_threshold": config.SLOW_COVER_DAYS,
            },
            "daily": [int(row.get(f"day_{index}", 0)) for index in range(config.TREND_DAYS)],
            "status": "unclassified",
        }
        items.append(item)
        if age is None or age < config.NEW_DAYS:
            item["status"] = "new" if age is not None else "unclassified"
        elif product_season(row["season_start"], row["season_end"], today.month) == "off_season":
            item["status"] = "off_season"
        elif not sold and stock > 0:
            item["status"] = "dead"
        elif sold > 0:
            categories[item["category"].casefold()].append((sold, item))
    for category in categories.values():
        category.sort(key=lambda entry: -entry[0])
        size = len(category)
        if size < 2 or category[0][0] == category[-1][0]:
            continue
        fast_end = ceil(size * config.FAST_SHARE)
        slow_start = max(fast_end, size - ceil(size * config.SLOW_SHARE))
        rank = 1
        for index, (sold, item) in enumerate(category):
            if index and sold != category[index - 1][0]:
                rank = index + 1
            item["evidence"].update(rank=rank, compared=size)
            if index < fast_end and sold > category[fast_end][0]:
                item["status"] = "fast"
            elif (index >= slow_start and sold < category[slow_start - 1][0]
                  and item["evidence"]["stock"] * config.SALES_DAYS > sold * config.SLOW_COVER_DAYS):
                item["status"] = "slow"
    return items
