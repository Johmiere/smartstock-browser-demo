"""Reset a dedicated, explicitly configured synthetic store."""
from datetime import datetime, timedelta, timezone
import os

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas import ProductCreate
from app.security import current_user, require_csrf, require_owner
from scripts.generate_panel_demo import ITEMS, sales_rows, stock_rows


MARKER = "Synthetic panel reset fixture"
CONFIRMATION = "RESET DEMO"
RESET_TABLES = (
    "stock_movement", "bundle_sale", "sales", "sale_transaction", "reorder_decision",
    "reorder_draft", "store_bundle", "stock_batch", "sales_import_batch", "stock_import_file",
    "daily_sales_target", "period_sales_target", "product",
)


class ResetRequest(BaseModel):
    confirmation: str


def configured_for_store(db, user):
    store = int(user["store_id"])
    if (user["users_role"] != "owner" or db.get_bind().dialect.name != "sqlite"
            or os.getenv("SMARTSTOCK_RESET_DEMO_STORE_ID", "").strip() != str(store)):
        return False
    return db.execute(text("SELECT 1 FROM store WHERE store_id=:store AND store_location=:marker"),
                      {"store": store, "marker": MARKER}).first() is not None


def create_demo_reset_router(insert_product, receive_inventory):
    router = APIRouter(prefix="/api/demo")

    @router.get("/reset")
    def reset_status(request: Request, db: Session = Depends(get_db)):
        return {"enabled": configured_for_store(db, current_user(request, db))}

    @router.post("/reset")
    def reset_demo(payload: ResetRequest, request: Request, db: Session = Depends(get_db)):
        require_csrf(request)
        user = current_user(request, db)
        require_owner(user)
        if not configured_for_store(db, user):
            raise HTTPException(403, "Reset is available only in the dedicated synthetic demo store.")
        if payload.confirmation != CONFIRMATION:
            raise HTTPException(422, "Type RESET DEMO to confirm.")
        store = int(user["store_id"])
        owner = int(user["users_id"])
        today = datetime.now(timezone(timedelta(hours=8))).date()
        scope = {"store": store}
        loaded_sales = sales_rows(today)
        try:
            # Acquire the SQLite write lock and recheck the store marker before clearing anything.
            lock = db.execute(text("""
                UPDATE store SET store_location=store_location
                WHERE store_id=:store AND store_location=:marker
            """), {**scope, "marker": MARKER})
            if lock.rowcount != 1:
                raise HTTPException(409, "The demo store setting changed. Refresh before trying again.")
            db.execute(text("""
                DELETE FROM checkout_details WHERE transaction_id IN (
                    SELECT transaction_id FROM sale_transaction WHERE store_id=:store
                )
            """), scope)
            for table in RESET_TABLES:
                db.execute(text(f"DELETE FROM {table} WHERE store_id=:store"), scope)

            catalog = {}
            for name, sku, category, price, threshold in ITEMS:
                cost = max(1, price * 3 // 5)
                season = {"season_start_month": 11, "season_end_month": 12} if sku == "PANEL-SEASONAL" else {}
                product = ProductCreate(product_name=name, product_barcode=sku, product_quantity=0,
                                        category=category, price=price, unit_cost=cost, reorder_level=threshold,
                                        supplier_lead_time_days=3,
                                        is_perishable=category in {"Bread", "Frozen goods"},
                                        default_shelf_life_days=3 if category == "Bread" else None, **season)
                catalog[sku] = (insert_product(product, user, db), cost)
            initial = today - timedelta(days=180)
            db.execute(text("""
                UPDATE product SET product_date_added=:initial, reorder_supplier=:supplier WHERE store_id=:store
            """), {**scope, "initial": initial, "supplier": "Panel Demo Supplier"})
            for sku, quantity, expiry, no_expiry, made, shelf_life in stock_rows(today):
                expiry_date = made + timedelta(days=shelf_life) if made else expiry or None
                receive_inventory(db, catalog[sku][0], store, owner, quantity, expiry_date,
                                  "Opening batch from synthetic demo reset", no_expiry=no_expiry == "yes")
            db.execute(text("""
                INSERT INTO sales (store_id, product_id, sale_quantity, sale_date, sale_unit_price,
                                   sale_unit_cost, sale_discount_amount, sale_type, import_line_key)
                VALUES (:store, :product, :quantity, :day, :price, :cost, 0, :kind, :line_key)
            """), [{**scope, "product": catalog[sku][0], "quantity": qty, "day": day,
                     "price": price, "cost": catalog[sku][1], "line_key": line_key,
                     "kind": "seasonal" if sku == "PANEL-SEASONAL" else "general"}
                    for day, sku, qty, line_key, price in loaded_sales])
            db.commit()
        except Exception:
            db.rollback()
            raise
        return {"products": len(catalog), "batches": len(stock_rows(today)), "sales_rows": len(loaded_sales)}

    return router
