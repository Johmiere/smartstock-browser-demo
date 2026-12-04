import json
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

from fastapi import APIRouter, Depends, Request
from fastapi.responses import HTMLResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.database import get_db
from app.security import current_user, require_owner
from app.services.confidence_indicator import score_confidence
from app.services.reorder import drafts, recommendations


def confidence_page(path: Path) -> HTMLResponse:
    page = path.read_text(encoding="utf-8")
    page = page.replace(
        "</head>",
        '<link rel="stylesheet" href="/assets/css/confidence-indicator.css"></head>',
        1,
    )
    page = page.replace(
        '<script src="/assets/js/reorder.js',
        '<script src="/assets/js/confidence-indicator.js"></script>\n'
        '<script src="/assets/js/reorder.js',
        1,
    )
    return HTMLResponse(page)


def _start_of_history(row: dict, cutoff: date) -> date:
    days = row.get("history_days")
    return cutoff - timedelta(days=days) if isinstance(days, int) and days > 0 else cutoff


def _recorded_selling_days(db: Session, store_id: int, start: date, cutoff: date) -> dict:
    selling_days = defaultdict(list)
    if start < cutoff:
        rows = db.execute(text(
            "SELECT product_id, DATE(sale_date) AS day FROM sales "
            "WHERE store_id=:store AND sale_date>=:start AND sale_date<:cutoff "
            "GROUP BY product_id, DATE(sale_date) HAVING SUM(sale_quantity) <> 0"
        ), {"store": store_id, "start": start, "cutoff": cutoff})
        for product_id, day in rows:
            selling_days[int(product_id)].append(date.fromisoformat(str(day)))
    return selling_days


def _score(row: dict, cutoff: date, selling_days: list[date]) -> dict:
    start = _start_of_history(row, cutoff)
    days = (cutoff - start).days
    count = sum(start <= day < cutoff for day in selling_days) if days else 0
    share = (days - count) / days if days else None
    return score_confidence(row.get("daily") or (), days, share)


def create_confidence_router(engine, seasonal_item) -> APIRouter:
    router = APIRouter()

    @router.get("/api/reorder/confidence")
    def confidence(request: Request, db: Session = Depends(get_db)) -> dict:
        user = current_user(request, db)
        require_owner(user)
        store_id = int(user["store_id"])
        today = date.today()
        current = recommendations(db, store_id, engine, seasonal_item, today)
        saved = [
            (row, json.loads(row["snapshot"]))
            for row in db.execute(drafts.select().where(drafts.c.store_id == store_id)
                                  .order_by(drafts.c.id.desc()).limit(200)).mappings()
        ]
        starts = [_start_of_history(row, today) for row in current]
        starts.extend(_start_of_history(snapshot, row["created_day"]) for row, snapshot in saved)
        selling_days = _recorded_selling_days(db, store_id, min(starts, default=today), today)
        return {
            "today": today,
            "store_id": store_id,
            "recommendations": {
                row["product_id"]: _score(row, today, selling_days[row["product_id"]])
                for row in current
            },
            "drafts": {
                row["id"]: {
                    **_score(snapshot, row["created_day"], selling_days[row["product_id"]]),
                    "reconstructed": True,
                }
                for row, snapshot in saved
            },
        }

    return router
