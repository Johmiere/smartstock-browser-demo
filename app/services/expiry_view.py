"""Read-only expiry data from positive-quantity batches in the signed-in store."""
import os

from fastapi import APIRouter, Depends, Request
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.database import get_db
from app.security import current_user

enabled = os.getenv("ENABLE_EXPIRY_VIEW", "false").strip().lower() == "true"
PAGES = {"low-stock"}
router = APIRouter()


def mount_assets(markup):
    assets = ('<link rel="stylesheet" href="/assets/css/expiry-view.css?v=centered-1">'
              '<script defer src="/assets/js/expiry-dates.js?v=english-1"></script>'
              '<script defer src="/assets/js/expiry-view.js?v=near-expiry-1"></script>')
    return markup.replace("</head>", assets + "</head>", 1)


@router.get("/api/expiry-tracker")
def list_batches(request: Request, db: Session = Depends(get_db)):
    store_id = current_user(request, db)["store_id"]
    result = db.execute(text("""
        SELECT p.product_id, p.product_name, p.product_category AS category,
               b.batch_id, b.expiry_date, b.quantity_remaining AS quantity
        FROM stock_batch b
        JOIN product p ON p.product_id=b.product_id AND p.store_id=b.store_id
        WHERE b.store_id=:store AND b.quantity_remaining>0
        ORDER BY CASE WHEN b.expiry_date IS NULL THEN 1 ELSE 0 END, b.expiry_date, b.batch_id
    """), {"store": store_id})
    return [dict(row) for row in result.mappings()]
