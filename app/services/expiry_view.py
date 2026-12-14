"""Expiry dates for active batches in the signed-in store."""
from datetime import date
import os

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.database import get_db
from app.security import current_user, require_csrf, require_owner
from app.services.account_admin import inventory_policy

enabled = os.getenv("ENABLE_EXPIRY_VIEW", "false").strip().lower() == "true"
PAGES = {"low-stock"}
router = APIRouter()


def mount_assets(markup):
    assets = ('<link rel="stylesheet" href="/assets/css/expiry-view.css?v=centered-1">'
              '<script defer src="/assets/js/expiry-dates.js?v=hours-1"></script>'
              '<script defer src="/assets/js/expiry-view.js?v=store-window-1"></script>')
    return markup.replace("</head>", assets + "</head>", 1)


@router.get("/api/expiry-tracker")
def list_batches(request: Request, db: Session = Depends(get_db)):
    store_id = current_user(request, db)["store_id"]
    result = db.execute(text("""
        SELECT p.product_id, p.product_name, p.product_category AS category,
               b.batch_id, b.received_at, b.expiry_date, b.no_expiry, b.quantity_remaining AS quantity
        FROM stock_batch b
        JOIN product p ON p.product_id=b.product_id AND p.store_id=b.store_id
        WHERE b.store_id=:store AND b.quantity_remaining>0
        ORDER BY CASE WHEN b.expiry_date IS NULL THEN 1 ELSE 0 END, b.expiry_date, b.batch_id
    """), {"store": store_id})
    return [dict(row) for row in result.mappings()]


@router.get("/api/expiry-tracker/policy")
def expiry_policy(request: Request, db: Session = Depends(get_db)):
    user = current_user(request, db)
    return {"expiry_alert_days": inventory_policy(db, user["store_id"])["expiry_alert_days"]}


class BatchExpiryUpdate(BaseModel):
    expiry_date: date


@router.patch("/api/expiry-tracker/{batch_id}")
def complete_batch_expiry(
    batch_id: int, payload: BatchExpiryUpdate, request: Request, db: Session = Depends(get_db),
):
    require_csrf(request)
    user = current_user(request, db)
    require_owner(user)
    params = {"batch_id": batch_id, "store": user["store_id"], "expiry": payload.expiry_date}
    batch = db.execute(text("""
        SELECT received_at, expiry_date, no_expiry FROM stock_batch
        WHERE batch_id=:batch_id AND store_id=:store AND quantity_remaining>0
    """), params).mappings().first()
    if batch is None:
        raise HTTPException(404, "Active batch not found in your store.")
    if batch["expiry_date"] is not None or batch["no_expiry"]:
        raise HTTPException(409, "This batch already has an expiry setting. Refresh the tracker.")
    if batch["received_at"] and payload.expiry_date < date.fromisoformat(str(batch["received_at"])[:10]):
        raise HTTPException(422, "Expiry cannot be before the batch was received.")
    changed = db.execute(text("""
        UPDATE stock_batch SET expiry_date=:expiry
        WHERE batch_id=:batch_id AND store_id=:store AND expiry_date IS NULL AND no_expiry=0 AND quantity_remaining>0
    """), params)
    if changed.rowcount != 1:
        db.rollback()
        raise HTTPException(409, "This batch changed. Refresh the tracker.")
    db.commit()
    return {"batch_id": batch_id, "expiry_date": payload.expiry_date}
