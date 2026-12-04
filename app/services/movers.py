"""Read-only store-scoped mover metrics, cached for ten minutes."""
import os
from datetime import datetime, timedelta, timezone
from threading import Lock
from time import monotonic

from fastapi import APIRouter, Depends, Request
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.database import get_db
from app.security import current_user
from app.services import movers_config as config
from app.services.movers_rules import classify

enabled = os.getenv("ENABLE_MOVERS", "false").lower() == "true"
router = APIRouter()
_cache = {}
_lock = Lock()


def mount_assets(markup):
    assets = '<link rel="stylesheet" href="/assets/css/movers.css?v=modal-evidence-1"><script defer src="/assets/js/movers.js?v=seasonal-review-1"></script>'
    return markup.replace("</head>", assets + "</head>", 1)


@router.get("/api/movers")
def movers(request: Request, db: Session = Depends(get_db)):
    store = current_user(request, db)["store_id"]
    today = datetime.now(timezone(timedelta(hours=8))).date()
    key = (store, today)
    now = monotonic()
    with _lock:
        for expired in [k for k, value in _cache.items() if value[0] <= now]:
            del _cache[expired]
        if key in _cache:
            return _cache[key][1]
    end = today
    daily_dates = {f"day_{index}": end - timedelta(days=config.TREND_DAYS - index)
                   for index in range(config.TREND_DAYS)}
    daily_select = ", ".join(f"SUM(CASE WHEN DATE(sale_date)=:{key} THEN sale_quantity ELSE 0 END) AS {key}"
                             for key in daily_dates)
    daily_columns = ", ".join(f"COALESCE(s.{key},0) AS {key}" for key in daily_dates)
    result = db.execute(text(f"""
        SELECT p.product_id AS id, p.product_name AS name, p.product_category AS category,
               p.product_date_added AS added, COALESCE(p.product_quantity,0) AS stock,
               p.season_start_month AS season_start, p.season_end_month AS season_end,
               COALESCE(s.sold,0) AS sold, COALESCE(s.review_sold,0) AS review_sold, COALESCE(s.recent,0) AS recent,
               COALESCE(s.previous,0) AS previous, {daily_columns}
        FROM product p LEFT JOIN (
            SELECT product_id, SUM(CASE WHEN sale_date>=:velocity_start THEN sale_quantity ELSE 0 END) AS sold,
                   SUM(sale_quantity) AS review_sold,
                   SUM(CASE WHEN sale_date>=:recent THEN sale_quantity ELSE 0 END) AS recent,
                   SUM(CASE WHEN sale_date>=:previous AND sale_date<:recent THEN sale_quantity ELSE 0 END) AS previous,
                   {daily_select}
            FROM sales WHERE store_id=:store AND sale_date>=:start AND sale_date<:end
            GROUP BY product_id
        ) s ON p.product_id=s.product_id
        WHERE p.store_id=:store ORDER BY p.product_id
    """), {**daily_dates, "store": store, "start": end - timedelta(days=config.DEADSTOCK_REVIEW_DAYS), "end": end,
           "velocity_start": end - timedelta(days=config.SALES_DAYS),
           "recent": end - timedelta(days=config.TREND_DAYS), "previous": end - timedelta(days=2*config.TREND_DAYS)})
    items = classify(result.mappings(), today)
    with _lock:
        if len(_cache) < 128:
            _cache[key] = (now + config.CACHE_SECONDS, items)
    return items
