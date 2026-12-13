from __future__ import annotations

import csv
import io
import logging
import os
import re
import secrets
from time import monotonic
from threading import Lock
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from hashlib import sha256
from pathlib import Path
from typing import Any, Literal

import httpx
from fastapi import Query, Depends, FastAPI, Form, HTTPException, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session
from starlette.middleware.sessions import SessionMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.core import (
    APP_ALLOWED_HOSTS,
    CHRONOS_DEVICE,
    CHRONOS_ENABLED,
    CHRONOS_MODEL,
    DISCOUNT_RATE,
    SESSION_HTTPS_ONLY,
    SESSION_SECRET,
)
from app.database import SessionLocal, engine, get_db
from app.services import account_admin, expiry_view, movers
from app.scanner import pairings as scanner_pairings, router as scanner_router
from app.services.sales_import import router as sales_import_router
from app.services.stock_import import create_stock_import_router, migrate_stock_imports
from app.services.bundles import PREFIX as BUNDLE_PREFIX, get_bundle, migrate_bundles, record_bundle_sale
import asyncio
from app.services.bundles import router as bundles_router, nightly_pairs
from app.services.demo_reset import create_demo_reset_router
from app.schemas import (
    CheckoutRequest,
    LoginRequest,
    ProductCreate,
    ProductMaintenance,
    RegisterRequest,
    SaleType,
    StockAdjustment,
)
from app.security import (
    APP_CONTENT_SECURITY_POLICY,
    current_user,
    csrf_token,
    hash_password,
    require_csrf,
    require_owner,
    verify_password,
)
from app.services.product_review import product_action, product_review_summary
from app.services.classification import classify_item, days_until_next_season, product_season
from app.services.seasonal import build_seasonal_evidence, season_history_floor, summarize_expiry
from app.services.sales_performance import sales_performance
from app.services.confidence_indicator import enabled as confidence_enabled
from app.services.confidence_routes import confidence_page, create_confidence_router
from app.services.reorder import create_router as create_reorder_router
from app.services.defense_trial import daily_actions, router as defense_trial_router, stock_records
from app.services.forecasting import ForecastEngine, daily_series, evaluate_forecasts, forecast_for_horizon, recommend_regression

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("ssai")
STATIC_DIR = Path(__file__).resolve().parent / "static"
forecast_engine = ForecastEngine()
ADAPTIVE_NAVIGATION_ENABLED = os.getenv("ENABLE_ADAPTIVE_NAVIGATION", "false").strip().lower() == "true"
PUBLIC_DEMO_SIGNUP = SESSION_HTTPS_ONLY and os.getenv("ENABLE_PUBLIC_DEMO_SIGNUP", "false").lower() == "true"

app = FastAPI(
    title="Smart Stock AI",
    version="1.0.0",
    description="Python FastAPI backend for the Smart Stock AI demo.",
    docs_url=None if SESSION_HTTPS_ONLY else "/docs",
    redoc_url=None if SESSION_HTTPS_ONLY else "/redoc",
)
app.add_middleware(
    SessionMiddleware,
    secret_key=SESSION_SECRET,
    same_site="lax",
    https_only=SESSION_HTTPS_ONLY,
    max_age=60 * 60 * 8,
)
if ADAPTIVE_NAVIGATION_ENABLED:
    @app.get("/assets/reorder.html", include_in_schema=False)
    def adaptive_reorder_page(request: Request, db: Session = Depends(get_db)) -> Response:
        return static_page("reorder", request, db)


app.mount("/assets", StaticFiles(directory=STATIC_DIR), name="assets")
app.include_router(scanner_router)
app.include_router(sales_import_router)
app.include_router(defense_trial_router)
app.include_router(account_admin.router)
if movers.enabled:
    app.include_router(movers.router)
if expiry_view.enabled:
    app.include_router(expiry_view.router)
app.add_api_route("/api/inventory/actions", account_admin.inventory_summary, methods=["GET"])
app.add_api_route("/api/auth/change-password", account_admin.change_password, methods=["POST"])


@app.middleware("http")
async def protect_browser_traffic(request: Request, call_next):
    path = request.url.path
    if SESSION_HTTPS_ONLY and request.url.scheme != "https" and path != "/api/health":
        response = JSONResponse({"detail": "Connect to Smart Stock using HTTPS."}, status_code=400)
    elif SESSION_HTTPS_ONLY and (
        (path == "/api/auth/register" and not PUBLIC_DEMO_SIGNUP) or path.startswith("/api/locations/")
    ):
        response = JSONResponse({"detail": "Ask the store owner to arrange an account."}, status_code=403)
    else:
        response = await call_next(request)

    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    content_type = response.headers.get("content-type", "")
    if path.startswith("/api/") or content_type.startswith("text/html"):
        response.headers["Cache-Control"] = "no-store"
    if content_type.startswith("text/html") and path not in {"/docs", "/redoc", "/docs/oauth2-redirect"}:
        response.headers["Content-Security-Policy"] = APP_CONTENT_SECURITY_POLICY
    if SESSION_HTTPS_ONLY and request.url.scheme == "https":
        response.headers["Strict-Transport-Security"] = "max-age=31536000"
    return response


app.add_middleware(TrustedHostMiddleware, allowed_hosts=APP_ALLOWED_HOSTS, www_redirect=False)


@app.exception_handler(RequestValidationError)
async def invalid_request(_request: Request, exc: RequestValidationError) -> JSONResponse:
    errors = [
        {field: error[field] for field in ("loc", "msg", "type")}
        for error in exc.errors()
    ]
    return JSONResponse({"detail": errors}, status_code=422)


@app.on_event("startup")
async def schedule_bundle_refresh():
    app.state.bundle_job = asyncio.create_task(nightly_pairs())


@app.on_event("shutdown")
async def stop_bundle_refresh():
    job = app.state.bundle_job
    job.cancel()
    await asyncio.gather(job, return_exceptions=True)


@app.on_event("startup")
def load_ai_model() -> None:
    with engine.begin() as connection:
        account_admin.migrate(connection)
        migrate_stock_imports(connection)
        migrate_bundles(connection)
        if "no_expiry" not in {column["name"] for column in inspect(connection).get_columns("stock_batch")}:
            connection.execute(text("ALTER TABLE stock_batch ADD COLUMN no_expiry BOOLEAN NOT NULL DEFAULT 0"))
        product_columns = {column["name"] for column in inspect(connection).get_columns("product")}
        if "is_perishable" not in product_columns:
            connection.execute(text("ALTER TABLE product ADD COLUMN is_perishable BOOLEAN NOT NULL DEFAULT 0"))
        if "default_shelf_life_days" not in product_columns:
            connection.execute(text("ALTER TABLE product ADD COLUMN default_shelf_life_days INTEGER"))
        if "reorder_paused" not in product_columns:
            connection.execute(text("ALTER TABLE product ADD COLUMN reorder_paused BOOLEAN NOT NULL DEFAULT 0"))
        movement_columns = {column["name"] for column in inspect(connection).get_columns("stock_movement")}
        if "removal_reason" not in movement_columns:
            connection.execute(text("ALTER TABLE stock_movement ADD COLUMN removal_reason VARCHAR(24)"))
        if "loss_amount" not in movement_columns:
            connection.execute(text("ALTER TABLE stock_movement ADD COLUMN loss_amount DECIMAL(18,2)"))
        connection.execute(text("""
            CREATE TABLE IF NOT EXISTS period_sales_target (
                store_id INTEGER NOT NULL, period VARCHAR(10) NOT NULL,
                period_start DATE NOT NULL, target_cents BIGINT NOT NULL,
                PRIMARY KEY (store_id, period, period_start)
            )
        """))
        connection.execute(text("CREATE TABLE IF NOT EXISTS daily_sales_target (store_id INTEGER NOT NULL, sale_day DATE NOT NULL, target_cents BIGINT NOT NULL, PRIMARY KEY (store_id, sale_day))"))
        connection.execute(text("""
            CREATE TABLE IF NOT EXISTS checkout_details (
                transaction_id INTEGER PRIMARY KEY,
                payment_method VARCHAR(20),
                vat_exemption DECIMAL(14, 2) NOT NULL
            )
        """))
    forecast_engine.load(CHRONOS_ENABLED, CHRONOS_MODEL, CHRONOS_DEVICE)


def commit_or_rollback(db: Session) -> None:
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise


def rows(result: Any) -> list[dict]:
    return [dict(row) for row in result.mappings().all()]


def as_date(value: Any) -> date | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    return date.fromisoformat(str(value)[:10])


def mysql_for_update(db: Session) -> str:
    return " FOR UPDATE" if db.bind and db.bind.dialect.name in {"mysql", "mariadb"} else ""


def ensure_store_access(user: dict, store_id: int) -> None:
    if user["users_role"] != "owner" and int(user["store_id"]) != store_id:
        raise HTTPException(status_code=403, detail="This record is outside your store.")
    if int(user["store_id"]) != store_id:
        raise HTTPException(status_code=403, detail="Use your assigned store for this action.")


def batch_rows_for_product(db: Session, product_id: int, store_id: int, lock: bool = False) -> list[dict]:
    suffix = mysql_for_update(db) if lock else ""
    result = db.execute(
        text(
            "SELECT batch_id, quantity_remaining, expiry_date, received_at, no_expiry "
            "FROM stock_batch WHERE product_id = :product_id AND store_id = :store_id "
            "AND quantity_remaining > 0" + suffix
        ),
        {"product_id": product_id, "store_id": store_id},
    )
    batches = rows(result)
    batches.sort(
        key=lambda batch: (
            batch.get("expiry_date") is None,
            as_date(batch.get("expiry_date")) or date.max,
            batch.get("received_at") or datetime.max,
            int(batch["batch_id"]),
        )
    )
    return batches


def allocate_stock(
    db: Session,
    product: dict,
    quantity: int,
    movement_type: str,
    notes: str,
    user_id: int,
    sales_id: int | None = None,
    allow_expired: bool = False,
    removal_reason: str | None = None,
) -> list[dict]:
    """Deduct from nearest-expiry batches; caller owns the transaction."""
    batches = batch_rows_for_product(db, int(product["product_id"]), int(product["store_id"]), lock=True)
    needed = quantity
    balance = int(product.get("product_quantity") or 0)
    allocations: list[dict] = []
    today = philippine_day().date()
    for batch in batches:
        expiry = as_date(batch.get("expiry_date"))
        is_expired = expiry is not None and expiry < today
        if removal_reason == "expired" and not is_expired:
            continue
        if is_expired and not allow_expired:
            continue
        available = int(batch["quantity_remaining"])
        taken = min(needed, available)
        if taken <= 0:
            continue
        unit_cost = product.get("product_unit_cost")
        loss_amount = None
        if removal_reason in {"expired", "damaged", "spoiled", "missing"} and unit_cost is not None:
            loss_amount = (Decimal(str(unit_cost)) * taken).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        new_batch_qty = available - taken
        new_balance = balance - taken
        db.execute(
            text("UPDATE stock_batch SET quantity_remaining = :remaining WHERE batch_id = :batch_id"),
            {"remaining": new_batch_qty, "batch_id": batch["batch_id"]},
        )
        db.execute(
            text(
                "INSERT INTO stock_movement "
                "(product_id, store_id, users_id, movement_type, quantity, previous_quantity, "
                "new_quantity, notes, batch_id, sales_id, removal_reason, loss_amount) "
                "VALUES (:product_id, :store_id, :user_id, :movement_type, :quantity, "
                ":previous_quantity, :new_quantity, :notes, :batch_id, :sales_id, :removal_reason, :loss_amount)"
            ),
            {
                "product_id": product["product_id"],
                "store_id": product["store_id"],
                "user_id": user_id,
                "movement_type": movement_type,
                "quantity": taken,
                "previous_quantity": balance,
                "new_quantity": new_balance,
                "notes": notes[:255],
                "batch_id": batch["batch_id"],
                "sales_id": sales_id,
                "removal_reason": removal_reason,
                "loss_amount": str(loss_amount) if loss_amount is not None else None,
            },
        )
        allocations.append({"batch_id": int(batch["batch_id"]), "quantity": taken})
        needed -= taken
        balance = new_balance
        if needed == 0:
            break
    if needed > 0:
        raise HTTPException(
            status_code=409,
            detail=("Not enough expired stock for this removal." if removal_reason == "expired"
                    else "Not enough eligible batch stock. Reconcile stock batches before continuing."),
        )
    db.execute(
        text("UPDATE product SET product_quantity = :quantity WHERE product_id = :product_id"),
        {"quantity": balance, "product_id": product["product_id"]},
    )
    return allocations


def get_ai_item(db: Session, store_id: int, product_id: int, *, include_regression: bool = False) -> dict:
    product = db.execute(
        text(
            "SELECT product_id, store_id, product_name, product_barcode, product_quantity, "
            "product_date_added, product_category, product_unit, product_price, reorder_level, "
            "supplier_lead_time_days, safety_stock_units, product_projected_price, "
            "season_start_month, season_end_month, reorder_paused, "
            "COALESCE((SELECT expiry_alert_days FROM inventory_policy WHERE store_id=:store_id),7) AS expiry_alert_days "
            "FROM product WHERE product_id = :product_id AND store_id = :store_id"
        ),
        {"product_id": product_id, "store_id": store_id},
    ).mappings().first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found in this store.")
    item = dict(product)
    today = philippine_day().date()
    yesterday = today - timedelta(days=1)
    start_month = item["season_start_month"]
    end_month = item["season_end_month"]
    sale_season = product_season(start_month, end_month, today.month)
    off_season = sale_season == "off_season"
    history_floor = today - timedelta(days=364)
    query_floor = (
        season_history_floor(today, start_month, end_month) if sale_season != "general" else history_floor
    )
    sales_result = db.execute(
        text(
            "SELECT DATE(sale_date) AS sale_date, SUM(sale_quantity) AS sale_quantity "
            "FROM sales WHERE store_id = :store_id AND product_id = :product_id "
            "AND sale_date >= :history_floor AND sale_date < :today "
            "GROUP BY DATE(sale_date) ORDER BY DATE(sale_date)"
        ),
        {"store_id": store_id, "product_id": product_id, "history_floor": query_floor, "today": today},
    )
    sales = rows(sales_result)
    added = as_date(item.get("product_date_added")) or today
    earliest_sale = as_date(sales[0]["sale_date"]) if sales else None
    coverage_start = min(added, earliest_sale or added)
    series = daily_series(sales, max(history_floor, coverage_start), yesterday)
    history_days = len(series)
    last_28 = sum(series[-28:])
    stock = int(item.get("product_quantity") or 0)
    batches = batch_rows_for_product(db, product_id, store_id)
    dated_stock = [(as_date(batch.get("expiry_date")), int(batch["quantity_remaining"])) for batch in batches]
    no_expiry_units = sum(int(batch["quantity_remaining"]) for batch in batches if batch["no_expiry"])
    confirmed_no_expiry = stock > 0 and no_expiry_units == stock and all(batch["no_expiry"] for batch in batches)
    nearest_expiry = min((expiry for expiry, _ in dated_stock if expiry is not None), default=None)
    expiry_days = max(0, (nearest_expiry - today).days) if nearest_expiry else None
    lead_time = int(item.get("supplier_lead_time_days") or 0)
    safety_stock = int(item.get("safety_stock_units") or 0)
    reorder_point = int(item.get("reorder_level") or 0)
    seasonal_evidence = None
    if sale_season != "general":
        seasonal_evidence = build_seasonal_evidence(
            today=today, start_month=start_month, end_month=end_month,
            daily_sales={as_date(row["sale_date"]): float(row["sale_quantity"] or 0) for row in sales},
            coverage_start=coverage_start, batches=dated_stock, stock=stock,
            supplier_lead_days=lead_time, safety_stock=safety_stock,
        )
    evaluate_recent_sales = history_days >= 28 and (
        not seasonal_evidence or (today - seasonal_evidence["season_start"]).days >= 28
    )
    expiry_forecast = (
        forecast_for_horizon(forecast_engine, series, expiry_days)
        if expiry_days is not None and evaluate_recent_sales else None
    )
    lead_forecast = forecast_for_horizon(forecast_engine, series, lead_time)
    next_30_forecast = forecast_for_horizon(forecast_engine, series, 30)
    expiry_demand = expiry_forecast["median"] if expiry_forecast else None
    expiry = summarize_expiry(
        today, stock, dated_stock,
        upcoming_season=seasonal_evidence["season_start"] if off_season else None,
        expiry_alert_days=int(item["expiry_alert_days"]),
        no_expiry_units=no_expiry_units,
    )
    no_sales_in_90_days = history_days >= 90 and sum(series[-90:]) <= 0
    classification = classify_item(
        stock=expiry["sellable_stock"],
        expiry_demand=expiry_demand,
        sold_last_28_days=last_28,
        lead_time_demand=lead_forecast["median"],
        safety_stock=safety_stock,
        has_dated_stock=nearest_expiry is not None,
        confirmed_no_expiry=confirmed_no_expiry,
        no_sales_in_90_days=no_sales_in_90_days,
        expiry_status=expiry["expiry_status"],
        expiry_action=expiry["expiry_action"],
        evaluate_recent_sales=evaluate_recent_sales,
        reorder_point=reorder_point,
        off_season=off_season,
        seasonal_evidence=seasonal_evidence,
    )
    result = {
        "product_id": product_id,
        "product_name": item["product_name"],
        "barcode": item.get("product_barcode"),
        "current_stock": stock,
        "category": item.get("product_category") or "Other",
        "unit": item.get("product_unit") or "pieces",
        "price": float(item.get("product_price") or 0),
        "projected_price": item["product_projected_price"],
        "sale_season": sale_season,
        "season_start_month": start_month,
        "season_end_month": end_month,
        "days_to_season": days_until_next_season(start_month, today) if off_season else None,
        "seasonal_evidence": seasonal_evidence,
        "reorder_level": reorder_point,
        "reorder_paused": bool(item["reorder_paused"]),
        "supplier_lead_time_days": lead_time,
        "safety_stock_units": safety_stock,
        "nearest_expiry": nearest_expiry,
        "confirmed_no_expiry": confirmed_no_expiry,
        "days_to_expiry": expiry_days,
        "sold_last_28_days": last_28,
        "history_days": history_days,
        "data_status": "Enough data" if history_days >= 28 and any(series) else "Not enough data",
        "forecast_method": next_30_forecast["method"],
        "forecast_until_expiry": round(expiry_demand, 2) if expiry_demand is not None else None,
        "forecast_low": round(expiry_forecast["low"], 2) if expiry_forecast else None,
        "forecast_high": round(expiry_forecast["high"], 2) if expiry_forecast else None,
        "forecast_range_available": bool(expiry_forecast and expiry_forecast.get("interval_available", False)),
        "forecast_next_30_days": round(next_30_forecast["median"], 2),
        "lead_time_demand": round(lead_forecast["median"], 2),
        **expiry,
        **classification,
    }
    result["product_decision"] = product_action(result, no_sales_in_90_days=no_sales_in_90_days)
    if include_regression:
        result["regression_recommendation"] = recommend_regression(series)
    return result


def validate_incoming_expiry(expiry_date: date | None) -> None:
    if expiry_date is not None and expiry_date < philippine_day().date():
        raise HTTPException(422, "Expiry cannot be before the date stock is received.")


def receive_inventory(db, product_id, store_id, user_id, quantity, expiry_date, notes, *, price=None, no_expiry=False):
    validate_incoming_expiry(expiry_date)
    if expiry_date is None and not no_expiry:
        raise HTTPException(422, "Enter an expiry date or select No expiry.")
    product = db.execute(
        text("SELECT product_quantity, is_perishable FROM product WHERE product_id=:id AND store_id=:store" + mysql_for_update(db)),
        {"id": product_id, "store": store_id},
    ).mappings().first()
    if product is None:
        raise HTTPException(404, "Product not found in your store.")
    if product["is_perishable"] and no_expiry:
        raise HTTPException(422, "Perishable products need an expiry date.")
    before = int(product["product_quantity"] or 0)
    after = before + quantity
    if after > 2147483647:
        raise HTTPException(status_code=422, detail="That quantity is too large.")
    batch_result = db.execute(
        text(
            "INSERT INTO stock_batch (product_id, store_id, quantity_received, quantity_remaining, "
            "received_at, expiry_date, no_expiry, notes, created_by) "
            "VALUES (:product_id, :store_id, :quantity, :quantity, :received, :expiry, :no_expiry, :notes, :user_id)"
        ),
        {
            "product_id": product_id,
            "store_id": store_id,
            "quantity": quantity,
            "received": datetime.now(),
            "expiry": expiry_date,
            "no_expiry": no_expiry,
            "notes": notes or "Manual stock increase",
            "user_id": user_id,
        },
    )
    batch_id = int(batch_result.lastrowid)
    db.execute(
        text("UPDATE product SET product_quantity = :quantity, "
             "product_price = COALESCE(:price, product_price) WHERE product_id = :id AND store_id = :store"),
        {"quantity": after, "price": str(price) if price is not None else None, "id": product_id, "store": store_id},
    )
    db.execute(
        text(
            "INSERT INTO stock_movement (product_id, store_id, users_id, movement_type, quantity, "
            "previous_quantity, new_quantity, notes, batch_id) "
            "VALUES (:product_id, :store_id, :user_id, 'add', :quantity, :before, :after, :notes, :batch_id)"
        ),
        {
            "product_id": product_id, "store_id": store_id, "user_id": user_id,
            "quantity": quantity, "before": before, "after": after,
            "notes": notes or "Manual stock increase",
            "batch_id": batch_id,
        },
    )
    return before, after


app.include_router(create_reorder_router(forecast_engine, get_ai_item, receive_inventory))
app.include_router(create_stock_import_router(receive_inventory))
app.include_router(bundles_router)
CONFIDENCE_ENABLED = confidence_enabled()
if CONFIDENCE_ENABLED:
    app.include_router(create_confidence_router(forecast_engine, get_ai_item))


def check_database(db: Session) -> None:
    try:
        db.execute(text("SELECT 1"))
    except SQLAlchemyError as exc:
        raise HTTPException(
            status_code=503,
            detail="Cannot connect to MySQL. Start XAMPP MySQL, import the SQL files, and check backend/.env.",
        ) from exc


def adaptive_navigation_page(markup: str) -> HTMLResponse:
    markup = re.sub(
        r'(/assets/(?:js/(?:workspace-nav|workspace-settings|mobile-shell|app|reorder)|css/(?:workspace|mobile-pos-items|calm-palette|mobile-orders))\.(?:js|css))(?:\?[^"\s]*)?',
        r'\1?v=panel-restock-risk-1',
        markup,
    )
    markup = markup.replace('<html lang="en">', '<html lang="en" data-adaptive-navigation>', 1)
    styles = '<link rel="stylesheet" href="/assets/css/adaptive-navigation.css">'
    return HTMLResponse(markup.replace("</head>", f"{styles}</head>", 1))


@app.get("/", include_in_schema=False)
def home() -> Response:
    path = STATIC_DIR / "index.html"
    if ADAPTIVE_NAVIGATION_ENABLED:
        return adaptive_navigation_page(path.read_text(encoding="utf-8"))
    return FileResponse(path)


@app.get("/login", include_in_schema=False)
def login_page(request: Request, db: Session = Depends(get_db)) -> Response:
    try:
        current_user(request, db)
    except HTTPException as error:
        if error.status_code != 401:
            raise
        return RedirectResponse("/", status_code=303)
    return RedirectResponse("/dashboard.html", status_code=303)


@app.get("/admin", include_in_schema=False)
@app.get("/admin/users", include_in_schema=False)
def admin_page(request: Request, db: Session = Depends(get_db)) -> Response:
    try:
        user = current_user(request, db)
    except HTTPException as error:
        if error.status_code != 401:
            raise
        return RedirectResponse("/login", status_code=303)
    require_owner(user)
    return RedirectResponse("/users.html", status_code=303)


@app.get("/{page}.html", include_in_schema=False)
def static_page(page: str, request: Request, db: Session = Depends(get_db)) -> Response:
    allowed = {
        "dashboard", "products", "stock-history", "sales",
        "low-stock", "reports", "users", "phone-scanner", "reorder", "daily-digest", "change-password",
    }
    if page not in allowed:
        raise HTTPException(status_code=404, detail="Page not found.")
    if page in {"users", "reports"}:
        require_owner(current_user(request, db))
    path = STATIC_DIR / f"{page}.html"
    show_movers = movers.enabled and page == "low-stock"
    show_expiry = expiry_view.enabled and page in expiry_view.PAGES
    if show_movers or show_expiry:
        markup = path.read_text(encoding="utf-8")
        if show_movers:
            markup = movers.mount_assets(markup)
        if show_expiry:
            markup = expiry_view.mount_assets(markup)
        return adaptive_navigation_page(markup) if ADAPTIVE_NAVIGATION_ENABLED else HTMLResponse(markup)
    if ADAPTIVE_NAVIGATION_ENABLED and page != "phone-scanner":
        markup = (confidence_page(path).body.decode("utf-8") if page == "reorder" and CONFIDENCE_ENABLED
                  else path.read_text(encoding="utf-8"))
        return adaptive_navigation_page(markup)
    if page == "reorder" and CONFIDENCE_ENABLED:
        return confidence_page(path)
    return FileResponse(path)


@app.get("/api/health")
def health(db: Session = Depends(get_db)) -> dict:
    check_database(db)
    return {"status": "ok", "database": "connected", "backend": "FastAPI"}


@app.get("/api/auth/csrf")
def get_csrf(request: Request) -> dict:
    return {"csrf_token": csrf_token(request)}


@app.get("/api/auth/me")
def who_am_i(request: Request, db: Session = Depends(get_db)) -> dict:
    user = current_user(request, db)
    return {
        "user_id": int(user["users_id"]),
        "store_id": int(user["store_id"]),
        "role": user["users_role"],
        "first_name": user["users_fname"] or "",
        "last_name": user["users_lname"] or "",
        "email": user["cre_username"],
    }


@app.post("/api/auth/register")
def register(payload: RegisterRequest, request: Request, db: Session = Depends(get_db)) -> dict:
    require_csrf(request)
    if PUBLIC_DEMO_SIGNUP and (payload.store_option != "new" or payload.store_id is not None):
        raise HTTPException(status_code=403, detail="Public registration can only create a new store.")
    if PUBLIC_DEMO_SIGNUP:
        limit_public_signup(request)
    barangay_id = 1 if PUBLIC_DEMO_SIGNUP else payload.barangay_id
    email = payload.email.strip().lower()
    if payload.password != payload.confirm_password:
        raise HTTPException(status_code=422, detail="Passwords do not match.")
    if len(payload.password.encode("utf-8")) > 72:
        raise HTTPException(status_code=422, detail="Password is too long for the configured bcrypt hash.")
    if payload.store_option == "new" and not (payload.custom_store_name or "").strip():
        raise HTTPException(status_code=422, detail="Enter a store name.")
    if payload.store_option == "existing" and not payload.store_id:
        raise HTTPException(status_code=422, detail="Choose a store.")
    try:
        exists = db.execute(
            text("SELECT cre_id FROM credential WHERE LOWER(cre_username) = :email"),
            {"email": email},
        ).first()
        if exists:
            raise HTTPException(status_code=409, detail="That email is already registered.")
        if PUBLIC_DEMO_SIGNUP:
            if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
                raise HTTPException(422, "Enter a valid email address.")
        if not db.execute(
            text("SELECT brgy_id FROM barangay WHERE brgy_id = :id"),
            {"id": barangay_id},
        ).first():
            raise HTTPException(status_code=422, detail="Choose a valid barangay.")
        if payload.store_option == "new":
            store_result = db.execute(
                text("INSERT INTO store (store_name, store_location) VALUES (:name, :location)"),
                {"name": payload.custom_store_name.strip()[:50], "location": "Philippines" if PUBLIC_DEMO_SIGNUP else "Local demo"},
            )
            store_id = int(store_result.lastrowid)
        else:
            store_id = int(payload.store_id or 0)
            if not db.execute(
                text("SELECT store_id FROM store WHERE store_id = :id"), {"id": store_id}
            ).first():
                raise HTTPException(status_code=422, detail="Choose a valid store.")
        has_owner = db.execute(
            text("SELECT users_id FROM users WHERE store_id = :store_id AND users_role = 'owner' LIMIT 1"),
            {"store_id": store_id},
        ).first()
        # The first registered account for a store becomes its owner so a clean
        # demo database can be used without a manual role-changing SQL command.
        role = "clerk" if has_owner else "owner"
        user_result = db.execute(
            text(
                "INSERT INTO users (store_id, users_fname, users_mname, users_sname, "
                "users_lname, barangay_id, users_role) VALUES "
                "(:store_id, :first_name, :middle_name, :suffix_name, :last_name, :barangay_id, :role)"
            ),
            {
                "store_id": store_id,
                "first_name": payload.first_name.strip(),
                "middle_name": payload.middle_name.strip() or None,
                "suffix_name": payload.suffix_name.strip() or None,
                "last_name": payload.last_name.strip(),
                "barangay_id": barangay_id,
                "role": role,
            },
        )
        user_id = int(user_result.lastrowid)
        db.execute(
            text(
                "INSERT INTO credential (users_id, cre_username, cre_password, cre_status) "
                "VALUES (:user_id, :email, :password, 1)"
            ),
            {"user_id": user_id, "email": email, "password": hash_password(payload.password)},
        )
        commit_or_rollback(db)
        return {"message": "Account created. You can sign in now.", "role": role}
    except HTTPException:
        db.rollback()
        raise
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="That account or store could not be created. Check for duplicates.") from exc
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Registration failed")
        raise HTTPException(status_code=503, detail="Registration failed. Check MySQL and the SSAI database extension.") from exc


_login_attempts: dict[str, tuple[float, int]] = {}
_login_lock = Lock()


_signup_attempts: dict[str, tuple[float, int]] = {}
_signup_lock = Lock()


def limit_public_signup(request: Request) -> None:
    now = monotonic()
    client = request.client.host if request.client else "unknown"
    with _signup_lock:
        for key, (deadline, _) in list(_signup_attempts.items()):
            if deadline <= now:
                del _signup_attempts[key]
        deadline, attempts = _signup_attempts.get(client, (now + 600, 0))
        if attempts >= 5 or (client not in _signup_attempts and len(_signup_attempts) >= 10000):
            raise HTTPException(429, "Too many registration attempts. Try again in 10 minutes.")
        _signup_attempts[client] = (deadline, attempts + 1)


def limit_login(request: Request, email: str) -> None:
    now = monotonic()
    client = request.client.host if request.client else "unknown"
    with _login_lock:
        for key, (deadline, _) in list(_login_attempts.items()):
            if deadline <= now:
                del _login_attempts[key]
        for key, limit in ((f"ip:{client}", 35), (f"email:{email}", 12)):
            deadline, attempts = _login_attempts.get(key, (now + 300, 0))
            if attempts >= limit or (key not in _login_attempts and len(_login_attempts) >= 20000):
                raise HTTPException(429, "Too many sign-in attempts. Try again in a few minutes.")
            _login_attempts[key] = deadline, attempts + 1


@app.post("/api/auth/login")
def login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)) -> dict:
    require_csrf(request)
    email = payload.email.strip().lower()
    limit_login(request, email)
    row = db.execute(
        text(
            "SELECT u.users_id, u.store_id, u.users_role, c.cre_password, COALESCE(a.revision,0) AS revision, COALESCE(a.must_change,0) AS must_change "
            "FROM credential c JOIN users u ON u.users_id = c.users_id "
            "LEFT JOIN account_control a ON a.user_id=u.users_id WHERE LOWER(c.cre_username) = :email AND COALESCE(c.cre_status, 1) = 1 LIMIT 1"
        ),
        {"email": email},
    ).mappings().first()
    if not row or not verify_password(payload.password, row["cre_password"]):
        raise HTTPException(status_code=401, detail="Email or password is incorrect.")
    if payload.expected_role is not None and row["users_role"] != payload.expected_role:
        expected = "Owner" if payload.expected_role == "owner" else "Staff"
        raise HTTPException(status_code=403, detail=f"Enter the email and password for a {expected} account.")
    scanner_pairings.close_browser(request.session["csrf_token"])
    request.session.clear()
    request.session["user_id"] = int(row["users_id"])
    request.session["csrf_token"] = secrets.token_urlsafe(32)
    request.session["revision"] = row["revision"]
    destination = "/change-password.html" if row["must_change"] else "/dashboard.html"
    return {"message": "Signed in.", "next": destination, "role": row["users_role"]}


@app.post("/api/auth/logout")
def logout(request: Request) -> dict:
    require_csrf(request)
    scanner_pairings.close_browser(request.session["csrf_token"])
    request.session.clear()
    return {"message": "Signed out."}


@app.get("/api/locations/provinces")
def get_provinces(db: Session = Depends(get_db)) -> list[dict]:
    return rows(db.execute(text("SELECT prov_id, prov_name FROM province ORDER BY prov_name")))


@app.get("/api/locations/municipalities")
def get_municipalities(province_id: int, db: Session = Depends(get_db)) -> list[dict]:
    return rows(
        db.execute(
            text("SELECT mun_id, mun_name FROM municipality WHERE prov_id = :id ORDER BY mun_name"),
            {"id": province_id},
        )
    )


@app.get("/api/locations/barangays")
def get_barangays(municipality_id: int, db: Session = Depends(get_db)) -> list[dict]:
    return rows(
        db.execute(
            text("SELECT brgy_id, brgy_name FROM barangay WHERE mun_id = :id ORDER BY brgy_name"),
            {"id": municipality_id},
        )
    )


@app.get("/api/locations/stores")
def get_stores(db: Session = Depends(get_db)) -> list[dict]:
    return rows(db.execute(text("SELECT store_id, store_name FROM store ORDER BY store_id")))


@app.get("/api/products")
def get_products(
    request: Request,
    db: Session = Depends(get_db),
) -> list[dict]:
    user = current_user(request, db)
    result = db.execute(
        text(
            "SELECT p.product_id, p.store_id, p.product_name, p.product_barcode, "
            "COALESCE(p.product_quantity, 0) AS product_quantity, p.product_date_added, "
            "p.product_category, p.product_unit, p.product_price, p.reorder_level, "
            "p.supplier_lead_time_days, p.safety_stock_units, s.store_name, "
            "p.is_perishable, p.default_shelf_life_days, "
            "p.product_projected_price, p.product_unit_cost AS unit_cost, p.season_start_month, p.season_end_month, "
            "COALESCE((SELECT SUM(x.sale_quantity) FROM sales x WHERE x.product_id = p.product_id "
            "AND x.store_id = p.store_id), 0) AS total_units_sold, "
            "(SELECT MIN(b.expiry_date) FROM stock_batch b WHERE b.product_id = p.product_id "
            "AND b.store_id = p.store_id AND b.quantity_remaining > 0) AS nearest_expiry, "
            "EXISTS (SELECT 1 FROM sales x WHERE x.product_id = p.product_id) AS has_sales, "
            "EXISTS (SELECT 1 FROM stock_movement m WHERE m.product_id = p.product_id) AS has_movements "
            "FROM product p LEFT JOIN store s ON s.store_id = p.store_id "
            "WHERE p.store_id = :store_id ORDER BY p.product_name, p.product_id"
        ),
        {"store_id": int(user["store_id"])},
    )
    products = rows(result)
    current_month = date.today().month
    default_reorder_level = account_admin.inventory_policy(db, int(user["store_id"]))["low_threshold"]
    for product in products:
        product["effective_reorder_level"] = product["reorder_level"] or default_reorder_level
        if user["users_role"] != "owner":
            product.pop("unit_cost")
        product["sale_season"] = product_season(product["season_start_month"], product["season_end_month"], current_month)
    return products


def product_sale_type(product: dict, sale_date: date) -> SaleType:
    season = product_season(product["season_start_month"], product["season_end_month"], sale_date.month)
    if season == "in_season":
        return "seasonal"
    return "general"


def public_product_details(barcode: str) -> dict:
    # Only send a valid retail GTIN to the public catalog. Store SKUs stay local.
    if not re.fullmatch(r"[0-9]{8}|[0-9]{12,14}", barcode):
        return {"status": "manual"}
    checksum = sum(int(digit) * (3 if index % 2 else 1)
                   for index, digit in enumerate(reversed(barcode)))
    if checksum % 10:
        return {"status": "manual"}
    try:
        response = httpx.get(
            f"https://world.openfoodfacts.org/api/v2/product/{barcode}",
            params={"fields": "product_name,brands,quantity,categories_tags"},
            headers={"User-Agent": "SmartStockAI/1.0 (github.com/Johmiere/smartstock-browser-demo)"},
            timeout=3.0,
        )
        if response.status_code == 404:
            return {"status": "not_found"}
        response.raise_for_status()
        payload = response.json()
        product = payload.get("product") if isinstance(payload, dict) else None
        if not isinstance(product, dict):
            return {"status": "not_found"}
    except (httpx.HTTPError, ValueError):
        return {"status": "unavailable"}

    def label(field: str, limit: int) -> str:
        value = product.get(field)
        return " ".join(value.split())[:limit] if isinstance(value, str) else ""

    name = label("product_name", 100)
    brand = label("brands", 100)
    size = label("quantity", 44)
    if not any((name, brand, size)):
        return {"status": "not_found"}
    tags = product.get("categories_tags")
    tags = {tag for tag in tags if isinstance(tag, str)} if isinstance(tags, list) else set()
    category = (
        "Non-Food" if "en:non-food-products" in tags
        else "Beverage" if "en:beverages" in tags
        else "Food" if tags else None
    )
    return {"status": "found", "name": name, "brand": brand, "pack_size": size, "category": category}


@app.get("/api/products/lookup")
def lookup_product(barcode: str, request: Request, db: Session = Depends(get_db), catalog: bool = False) -> dict:
    user = current_user(request, db)
    today = philippine_day().date()
    row = db.execute(
        text(
            "SELECT p.product_id, p.product_name, p.product_barcode, "
            "COALESCE(p.product_quantity,0) AS product_quantity, p.product_price, p.product_unit, "
            "p.product_category, p.season_start_month, p.season_end_month, "
            "p.is_perishable, p.default_shelf_life_days, "
            "(SELECT COALESCE(SUM(b.quantity_remaining),0) FROM stock_batch b "
            "WHERE b.product_id=p.product_id AND b.store_id=p.store_id AND b.quantity_remaining>0 "
            "AND (b.expiry_date IS NULL OR b.expiry_date>=:today)) AS batch_quantity "
            "FROM product p WHERE p.store_id=:store_id AND p.product_barcode=:barcode LIMIT 1"
        ),
        {"store_id": int(user["store_id"]), "barcode": barcode.strip(), "today": today},
    ).mappings().first()
    if not row:
        if catalog:
            require_owner(user)
            return public_product_details(barcode.strip())
        if barcode.strip().upper().startswith(BUNDLE_PREFIX):
            bundle = get_bundle(db, int(user["store_id"]), barcode.strip().upper())
            if bundle is not None and bundle["stock"] > 0:
                return {
                    "product_id": bundle["barcode"], "is_bundle": True,
                    "product_name": " + ".join(item["product_name"] for item in bundle["items"]),
                    "product_barcode": bundle["barcode"], "sellable_quantity": bundle["stock"],
                    "product_price": sum(bundle["prices"]), "product_category": "Bundle", "product_unit": "bundles",
                }
            raise HTTPException(404, "This bundle is sold out, expired, or unavailable.")
        raise HTTPException(status_code=404, detail="Unknown barcode. Ask the store owner to register this product.")
    product = dict(row)
    product["sellable_quantity"] = min(int(product["product_quantity"]), int(product.pop("batch_quantity")))
    product["sale_type"] = product_sale_type(product, today)
    return product


@app.post("/api/products")
def create_product(payload: ProductCreate, request: Request, db: Session = Depends(get_db)) -> dict:
    require_csrf(request)
    user = current_user(request, db)
    require_owner(user)
    try:
        product_id = insert_product(payload, user, db)
        commit_or_rollback(db)
        return {"product_id": product_id, "message": "Product added successfully."}
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "That barcode is already used in your store.") from exc


def insert_product(payload: ProductCreate, user: dict, db: Session, import_note: str | None = None) -> int:
    validate_incoming_expiry(payload.expiry_date)
    if payload.is_perishable and payload.no_expiry:
        raise HTTPException(422, "Perishable products need an expiry date.")
    if import_note is None and payload.product_quantity > 0 and payload.expiry_date is None and not payload.no_expiry:
        raise HTTPException(422, "Enter an expiry date or select No expiry for opening stock.")
    store_id = int(user["store_id"])
    result = db.execute(
        text(
            "INSERT INTO product (store_id, product_name, product_barcode, product_quantity, "
            "product_date_added, product_category, product_unit, product_price, reorder_level, "
            "supplier_lead_time_days, safety_stock_units, product_projected_price, product_unit_cost, "
            "season_start_month, season_end_month, is_perishable, default_shelf_life_days) "
            "VALUES (:store_id, :name, :barcode, :quantity, :today, :category, :unit, :price, "
            ":reorder, :lead, :safety, :projected_price, :unit_cost, :season_start_month, :season_end_month, "
            ":is_perishable, :default_shelf_life_days)"
        ),
        {
            "store_id": store_id,
            "name": payload.product_name.strip(),
            "barcode": payload.product_barcode.strip(),
            "quantity": payload.product_quantity,
            "today": date.today(),
            "category": payload.category.strip(),
            "unit": payload.unit.strip(),
            "price": Decimal(str(payload.price)).quantize(Decimal("0.01")),
            "projected_price": payload.projected_price,
            "unit_cost": payload.unit_cost,
            "season_start_month": payload.season_start_month,
            "season_end_month": payload.season_end_month,
            "reorder": payload.reorder_level,
            "lead": payload.supplier_lead_time_days,
            "safety": payload.safety_stock_units,
            "is_perishable": payload.is_perishable,
            "default_shelf_life_days": payload.default_shelf_life_days,
        },
    )
    product_id = int(result.lastrowid)
    if payload.product_quantity > 0:
        batch_result = db.execute(
            text(
                "INSERT INTO stock_batch (product_id, store_id, quantity_received, quantity_remaining, "
                "received_at, expiry_date, no_expiry, notes, created_by) "
                "VALUES (:product_id, :store_id, :quantity, :quantity, :received, :expiry, :no_expiry, :notes, :user_id)"
            ),
            {
                "product_id": product_id,
                "store_id": store_id,
                "quantity": payload.product_quantity,
                "received": datetime.now(),
                "expiry": payload.expiry_date,
                "no_expiry": payload.no_expiry,
                "notes": import_note or "Initial stock at product registration",
                "user_id": int(user["users_id"]),
            },
        )
        batch_id = int(batch_result.lastrowid)
        db.execute(
            text(
                "INSERT INTO stock_movement (product_id, store_id, users_id, movement_type, quantity, "
                "previous_quantity, new_quantity, notes, batch_id) "
                "VALUES (:product_id, :store_id, :user_id, :movement_type, :quantity, 0, :quantity, :notes, :batch_id)"
            ),
            {
                "product_id": product_id,
                "store_id": store_id,
                "user_id": int(user["users_id"]),
                "quantity": payload.product_quantity,
                "notes": import_note or "Initial stock when product was created",
                "batch_id": batch_id, "movement_type": "bulk_import" if import_note else "add",
            },
        )
    if import_note and payload.product_quantity == 0:
        db.execute(text("""
            INSERT INTO stock_movement (product_id, store_id, users_id, movement_type,
                quantity, previous_quantity, new_quantity, notes)
            VALUES (:product, :store, :user, 'bulk_import', 0, 0, 0, :notes)
        """), {"product": product_id, "store": store_id, "user": user["users_id"], "notes": import_note})
    return product_id

PRODUCT_CSV_COLUMNS = ("name", "sku", "category", "quantity", "unit", "price", "low_stock_threshold")


app.include_router(create_demo_reset_router(insert_product, receive_inventory))


@app.get("/api/imports/products/template")
def product_csv_template(request: Request, db: Session = Depends(get_db)):
    require_owner(current_user(request, db))
    return Response(",".join(PRODUCT_CSV_COLUMNS) + "\n", media_type="text/csv",
                    headers={"Content-Disposition": 'attachment; filename="products-template.csv"'})


@app.post("/api/imports/products")
def import_products(request: Request, file: UploadFile, confirm: bool = Form(False), db: Session = Depends(get_db)):
    require_csrf(request)
    owner = current_user(request, db)
    require_owner(owner)
    content = file.file.read(1_000_001)
    if len(content) > 1_000_000:
        raise HTTPException(413, "CSV must be 1 MB or smaller.")
    try:
        reader = csv.DictReader(io.StringIO(content.decode("utf-8-sig"), newline=""), strict=True)
        if len(reader.fieldnames or ()) != len(PRODUCT_CSV_COLUMNS) or set(reader.fieldnames or ()) != set(PRODUCT_CSV_COLUMNS):
            raise HTTPException(422, "Use the exact headers from the product template.")
        existing = db.execute(text("SELECT product_barcode FROM product WHERE store_id=:s"), {"s": owner["store_id"]})
        barcodes = {str(barcode).casefold() for barcode in existing.scalars()}
        valid, errors = [], []
        for line in reader:
            number = reader.line_num
            if number > 1002:
                raise HTTPException(422, "The CSV may contain up to 1,000 product rows.")
            try:
                if None in line or any(value is None or not value.strip() for value in line.values()):
                    raise ValueError("Row has an empty field or unexpected columns.")
                normalized = {key: value.strip() for key, value in line.items()}
                product = ProductCreate(
                    product_name=normalized["name"], product_barcode=normalized["sku"],
                    product_quantity=normalized["quantity"], category=normalized["category"],
                    unit=normalized["unit"], price=normalized["price"], reorder_level=normalized["low_stock_threshold"],
                )
                sku = product.product_barcode.casefold()
                if sku in barcodes:
                    raise ValueError("Duplicate SKU in this file or store.")
                barcodes.add(sku)
                valid.append(product)
            except ValidationError as error:
                errors.extend({"row": number, "reason": ".".join(map(str, entry["loc"])) + ": " + entry["msg"]}
                              for entry in error.errors(include_input=False))
            except ValueError as error:
                errors.append({"row": number, "reason": str(error)})
    except (UnicodeError, csv.Error) as error:
        raise HTTPException(422, "Use a valid UTF-8 CSV.") from error
    if not valid and not errors:
        errors.append({"row": 2, "reason": "Include at least one product."})
    if not confirm or errors:
        return {"row_count": len(valid), "preview": [product.model_dump(mode="json") for product in valid[:20]],
                "errors": errors, "imported": 0}
    filename = Path(file.filename or "products.csv").name[:85]
    notes = f"Bulk Import Received · {filename} · {len(valid)} rows"
    try:
        for product in valid:
            insert_product(product, owner, db, import_note=notes)
        commit_or_rollback(db)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(409, "A SKU was added since preview. No rows were imported.") from error
    return {"row_count": len(valid), "imported": len(valid), "errors": []}


@app.patch("/api/products/{product_id}/maintenance")
def update_product_maintenance(
    product_id: int,
    payload: ProductMaintenance,
    request: Request,
    db: Session = Depends(get_db),
) -> dict:
    require_csrf(request)
    user = current_user(request, db)
    require_owner(user)
    scope = {"product_id": product_id, "store_id": int(user["store_id"])}
    try:
        existing = db.execute(
            text(
                "SELECT product_price AS price, product_projected_price AS projected_price, "
                "product_unit_cost AS unit_cost, reorder_level, season_start_month, season_end_month, "
                "is_perishable, default_shelf_life_days, reorder_paused FROM product "
                "WHERE product_id = :product_id AND store_id = :store_id"
                + mysql_for_update(db)
            ),
            scope,
        ).mappings().first()
        if existing is None:
            raise HTTPException(status_code=404, detail="Product not found in this store.")
        changes = payload.model_dump(exclude_unset=True)
        if changes.get("is_perishable") and not existing["is_perishable"]:
            undated = db.execute(text("""
                SELECT 1 FROM stock_batch
                WHERE store_id=:store_id AND product_id=:product_id AND quantity_remaining>0 AND no_expiry=1
                LIMIT 1
            """), scope).first()
            if undated:
                raise HTTPException(409, "Review batches marked No expiry before making this product perishable.")
        db.execute(
            text(
                "UPDATE product SET product_price = :price, product_projected_price = :projected_price, "
                "product_unit_cost = :unit_cost, reorder_level = :reorder_level, "
                "is_perishable = :is_perishable, default_shelf_life_days = :default_shelf_life_days, "
                "reorder_paused = :reorder_paused, "
                "season_start_month = :season_start_month, season_end_month = :season_end_month "
                "WHERE product_id = :product_id AND store_id = :store_id"
            ),
            {**scope, **existing, **changes},
        )
        commit_or_rollback(db)
    except HTTPException:
        db.rollback()
        raise
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Product maintenance update failed")
        raise HTTPException(
            status_code=503, detail="Could not update product. Check the product maintenance migration."
        ) from exc
    return {"product_id": product_id, "message": "Product details updated."}


@app.post("/api/products/{product_id}/stock-adjustments")
def adjust_stock(
    product_id: int,
    payload: StockAdjustment,
    request: Request,
    db: Session = Depends(get_db),
) -> dict:
    require_csrf(request)
    if payload.price is not None and payload.action != "increase":
        raise HTTPException(422, "Price can only be set when receiving stock.")
    if payload.action == "decrease" and payload.removal_reason is None:
        raise HTTPException(422, "Choose a reason for reducing stock.")
    user = current_user(request, db)
    store_id = int(user["store_id"])
    if payload.price is not None:
        require_owner(user)
    try:
        product_row = db.execute(
            text(
                "SELECT product_id, store_id, product_quantity, product_unit_cost FROM product "
                "WHERE product_id = :product_id AND store_id = :store_id"
                + mysql_for_update(db)
            ),
            {"product_id": product_id, "store_id": store_id},
        ).mappings().first()
        if not product_row:
            raise HTTPException(status_code=404, detail="Product not found.")
        product = dict(product_row)
        before = int(product.get("product_quantity") or 0)
        if payload.action == "increase":
            before, after = receive_inventory(
                db, product_id, store_id, int(user["users_id"]), payload.quantity,
                payload.expiry_date, payload.notes.strip(), price=payload.price, no_expiry=payload.no_expiry,
            )
        else:
            if before < payload.quantity:
                raise HTTPException(status_code=409, detail="Cannot reduce stock below zero.")
            allocate_stock(
                db,
                product,
                payload.quantity,
                "reduce",
                payload.notes.strip() or "Manual stock decrease",
                int(user["users_id"]),
                allow_expired=payload.removal_reason != "sold_outside_pos",
                removal_reason=payload.removal_reason,
            )
            after = before - payload.quantity
        commit_or_rollback(db)
        return {"product_id": product_id, "previous_quantity": before, "new_quantity": after}
    except HTTPException:
        db.rollback()
        raise
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Stock adjustment failed")
        raise HTTPException(status_code=503, detail="Could not adjust stock. Check the SSAI database extension.") from exc


@app.delete("/api/products/{product_id}")
def delete_product(product_id: int, request: Request, db: Session = Depends(get_db)) -> dict:
    require_csrf(request)
    user = current_user(request, db)
    require_owner(user)
    store_id = int(user["store_id"])
    params = {"id": product_id, "store_id": store_id}
    product = db.execute(
        text(
            "SELECT product_id FROM product WHERE product_id = :id AND store_id = :store_id"
            + mysql_for_update(db)
        ),
        params,
    ).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found.")
    activity = db.execute(
        text(
            "SELECT "
            "(SELECT COUNT(*) FROM sales WHERE product_id = :id AND store_id = :store_id) AS sales_count, "
            "(SELECT COUNT(*) FROM stock_movement WHERE product_id = :id AND store_id = :store_id) AS movement_count"
        ),
        params,
    ).mappings().one()
    if int(activity["sales_count"]) or int(activity["movement_count"]):
        raise HTTPException(status_code=409, detail="Products with sales or stock history stay on record.")
    db.execute(
        text("DELETE FROM stock_batch WHERE product_id = :id AND store_id = :store_id"),
        {"id": product_id, "store_id": store_id},
    )
    result = db.execute(
        text("DELETE FROM product WHERE product_id = :id AND store_id = :store_id"),
        {"id": product_id, "store_id": store_id},
    )
    if not result.rowcount:
        db.rollback()
        raise HTTPException(status_code=404, detail="Product not found.")
    commit_or_rollback(db)
    return {"message": "Product deleted."}


@app.get("/api/stock/movements")
def get_stock_movements(
    request: Request,
    product_id: int | None = None,
    movement_type: str | None = None,
    user_id: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    page: int = 1,
    page_size: int = 25,
    db: Session = Depends(get_db),
) -> dict:
    user = current_user(request, db)
    page = max(1, page)
    page_size = min(100, max(1, page_size))
    clauses = ["m.store_id = :store_id"]
    params: dict[str, Any] = {"store_id": int(user["store_id"])}
    if product_id:
        clauses.append("m.product_id = :product_id")
        params["product_id"] = product_id
    if user_id is not None:
        clauses.append("m.users_id = :user_id")
        params["user_id"] = user_id
    if movement_type in {"add", "reduce", "return", "bulk_import"}:
        clauses.append("m.movement_type = :movement_type")
        params["movement_type"] = movement_type
    if date_from:
        clauses.append("m.movement_date >= :date_from")
        params["date_from"] = datetime.combine(date_from, datetime.min.time())
    if date_to:
        clauses.append("m.movement_date < :date_to")
        params["date_to"] = datetime.combine(date_to + timedelta(days=1), datetime.min.time())
    where = " AND ".join(clauses)
    total = db.execute(
        text("SELECT COUNT(*) FROM stock_movement m WHERE " + where), params
    ).scalar_one()
    params.update({"limit": page_size, "offset": (page - 1) * page_size, "show_cost": user["users_role"] == "owner"})
    movements = rows(
        db.execute(
            text(
                "SELECT m.movement_id, m.product_id, m.store_id, m.users_id, m.movement_type, "
                "m.quantity, m.previous_quantity, m.new_quantity, m.notes, m.movement_date, m.batch_id, "
                "m.removal_reason, CASE WHEN :show_cost THEN m.loss_amount END AS loss_amount, "
                "p.product_name, u.users_fname, u.users_lname "
                "FROM stock_movement m LEFT JOIN product p ON p.product_id = m.product_id "
                "LEFT JOIN users u ON u.users_id = m.users_id WHERE " + where
                + " ORDER BY m.movement_date DESC, m.movement_id DESC LIMIT :limit OFFSET :offset"
            ),
            params,
        )
    )
    return {"items": movements, "total": int(total), "page": page, "page_size": page_size}


@app.get("/api/stock/losses")
def stock_losses(request: Request, month: date | None = None, db: Session = Depends(get_db)) -> dict:
    user = current_user(request, db)
    require_owner(user)
    today = philippine_day().date()
    start = (month or today).replace(day=1)
    end = (start + timedelta(days=32)).replace(day=1)
    params = {"store": user["store_id"], "start": start, "end": end, "today": today}
    groups = rows(db.execute(text("""
        SELECT removal_reason AS reason, SUM(quantity) AS units,
               COALESCE(SUM(loss_amount), 0) AS amount,
               SUM(CASE WHEN loss_amount IS NULL THEN quantity ELSE 0 END) AS units_missing_cost
        FROM stock_movement
        WHERE store_id=:store AND movement_date>=:start AND movement_date<:end
          AND removal_reason IN ('expired', 'damaged', 'spoiled', 'missing')
        GROUP BY removal_reason ORDER BY removal_reason
    """), params))
    ready = rows(db.execute(text("""
        SELECT p.product_id, p.product_name, SUM(b.quantity_remaining) AS units
        FROM stock_batch b
        JOIN product p ON p.product_id=b.product_id AND p.store_id=b.store_id
        WHERE b.store_id=:store AND b.quantity_remaining>0 AND b.expiry_date<:today
        GROUP BY p.product_id, p.product_name ORDER BY p.product_name
    """), params))
    return {
        "month": start,
        "amount": sum((Decimal(str(group["amount"])) for group in groups), Decimal("0")),
        "units_missing_cost": sum(int(group["units_missing_cost"]) for group in groups),
        "reasons": groups,
        "ready": ready,
    }


@app.get("/api/stock")
def get_stock(request: Request, db: Session = Depends(get_db)) -> list[dict]:
    user = current_user(request, db)
    return rows(
        db.execute(
            text(
                "SELECT p.product_id, p.product_name, p.product_barcode, "
                "COALESCE(p.product_quantity,0) AS current_stock, "
                "(SELECT MIN(b.expiry_date) FROM stock_batch b WHERE b.product_id=p.product_id "
                "AND b.quantity_remaining>0 AND b.expiry_date IS NOT NULL) AS nearest_expiry "
                "FROM product p WHERE p.store_id=:store_id ORDER BY p.product_name"
            ),
            {"store_id": int(user["store_id"])},
        )
    )


def previous_checkout(
    db: Session, store_id: int, user_id: int, checkout_id: str, fingerprint: str
) -> dict | None:
    receipt = db.execute(
        text(
            "SELECT t.transaction_id, t.users_id, t.checkout_fingerprint, t.subtotal, "
            "t.discount_amount, t.total_amount, d.payment_method, d.vat_exemption "
            "FROM sale_transaction t LEFT JOIN checkout_details d ON d.transaction_id=t.transaction_id "
            "WHERE t.store_id=:store_id AND t.checkout_id=:checkout_id"
        ),
        {"store_id": store_id, "checkout_id": checkout_id},
    ).mappings().first()
    if receipt is None:
        return None
    if int(receipt["users_id"]) != user_id or receipt["checkout_fingerprint"] != fingerprint:
        raise HTTPException(status_code=409, detail="This checkout ID already belongs to another request.")
    sale_ids = db.execute(
        text(
            "SELECT sales_id FROM sales WHERE store_id=:store_id "
            "AND sale_transaction_id=:transaction_id ORDER BY sales_id"
        ),
        {"store_id": store_id, "transaction_id": receipt["transaction_id"]},
    ).scalars().all()
    return {
        "transaction_id": receipt["transaction_id"],
        "sales_ids": sale_ids,
        "subtotal": float(receipt["subtotal"]),
        "discount": round(float(receipt["discount_amount"]) - float(receipt["vat_exemption"] or 0), 2),
        "vat_exemption": float(receipt["vat_exemption"] or 0),
        "payment_method": receipt["payment_method"],
        "total": float(receipt["total_amount"]),
        "message": "This sale was already recorded.",
    }


@app.post("/api/sales")
def checkout(payload: CheckoutRequest, request: Request, db: Session = Depends(get_db)) -> dict:
    require_csrf(request)
    user = current_user(request, db)
    store_id = int(user["store_id"])
    user_id = int(user["users_id"])
    checkout_id = str(payload.checkout_id) if payload.checkout_id is not None else None
    if payload.vat_exempt and payload.discount_type == "none":
        raise HTTPException(422, "Select Senior Citizen or PWD to apply the VAT exemption.")
    fingerprint = ""
    if checkout_id is not None:
        excluded = {"checkout_id"}
        if not payload.vat_exempt:
            excluded.add("vat_exempt")
        if payload.payment_method is None:
            excluded.add("payment_method")
        fingerprint = sha256(payload.model_dump_json(exclude=excluded).encode()).hexdigest()
        previous = previous_checkout(db, store_id, user_id, checkout_id, fingerprint)
        if previous is not None:
            return previous

    sale_time = datetime.now()
    cart: list[dict] = []
    bundle_quantities: dict[str, int] = {}
    subtotal = Decimal("0.00")
    for line in payload.items:
        barcode = (line.barcode or "").strip().upper()
        if line.product_id is None and barcode.startswith(BUNDLE_PREFIX):
            bundle = get_bundle(db, store_id, barcode)
            total_bundles = bundle_quantities.get(barcode, 0) + line.quantity
            if bundle is None or bundle["stock"] < total_bundles:
                raise HTTPException(409, "There are not enough bundles available for this checkout.")
            bundle_quantities[barcode] = total_bundles
            for product, unit_price in zip(bundle["items"], bundle["prices"]):
                line_total = unit_price * line.quantity
                subtotal += line_total
                cart.append({"product": product, "quantity": line.quantity, "unit_price": unit_price,
                             "line_total": line_total, "bundle": barcode})
            continue
        if line.product_id:
            row = db.execute(
                text(
                    "SELECT product_id, store_id, product_name, product_barcode, product_quantity, product_price, "
                    "season_start_month, season_end_month "
                    "FROM product WHERE product_id = :id AND store_id = :store_id"
                ),
                {"id": line.product_id, "store_id": store_id},
            ).mappings().first()
        else:
            row = db.execute(
                text(
                    "SELECT product_id, store_id, product_name, product_barcode, product_quantity, product_price, "
                    "season_start_month, season_end_month "
                    "FROM product WHERE product_barcode = :barcode AND store_id = :store_id"
                ),
                {"barcode": (line.barcode or "").strip(), "store_id": store_id},
            ).mappings().first()
        if not row:
            raise HTTPException(status_code=404, detail=f"Unknown product/barcode: {line.barcode or line.product_id}")
        product = dict(row)
        if int(product.get("product_quantity") or 0) < line.quantity:
            raise HTTPException(status_code=409, detail=f"Insufficient stock for {product['product_name']}.")
        unit_price = Decimal(str(product.get("product_price") or 0)).quantize(Decimal("0.01"))
        line_total = unit_price * line.quantity
        subtotal += line_total
        cart.append({"product": product, "quantity": line.quantity, "unit_price": unit_price, "line_total": line_total})
    rate = Decimal(str(DISCOUNT_RATE)) if payload.discount_type in {"pwd", "senior"} else Decimal("0")
    discount_base = subtotal
    if payload.vat_exempt:
        discount_base = (subtotal / Decimal("1.12")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    vat_exemption = subtotal - discount_base
    discount = (discount_base * rate).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    reduction = vat_exemption + discount
    total = max(Decimal("0.00"), subtotal - reduction)
    try:
        transaction_result = db.execute(
            text(
                "INSERT INTO sale_transaction (store_id, users_id, subtotal, discount_type, "
                "discount_reference, discount_amount, total_amount, created_at, checkout_id, checkout_fingerprint) "
                "VALUES (:store_id, :user_id, :subtotal, :discount_type, :reference, :discount, :total, "
                ":sale_time, :checkout_id, :fingerprint)"
            ),
            {
                "store_id": store_id,
                "user_id": user_id,
                "subtotal": subtotal,
                "discount_type": payload.discount_type,
                "reference": payload.discount_reference.strip() or None,
                "discount": reduction,
                "total": total,
                "sale_time": sale_time,
                "checkout_id": checkout_id,
                "fingerprint": fingerprint if checkout_id else None,
            },
        )
        transaction_id = int(transaction_result.lastrowid)
        if payload.payment_method is not None or payload.vat_exempt:
            db.execute(
                text("INSERT INTO checkout_details (transaction_id, payment_method, vat_exemption) "
                     "VALUES (:transaction_id, :payment_method, :vat_exemption)"),
                {"transaction_id": transaction_id, "payment_method": payload.payment_method,
                 "vat_exemption": vat_exemption},
            )
        for barcode, quantity in sorted(bundle_quantities.items()):
            record_bundle_sale(db, store_id, transaction_id, barcode, quantity, sale_time)
        sale_ids = []
        cumulative_total = Decimal("0.00")
        allocated_discount = Decimal("0.00")
        for entry in cart:
            product = entry["product"]
            cumulative_total += entry["line_total"]
            if subtotal:
                cumulative_discount = (cumulative_total / subtotal * reduction).quantize(
                    Decimal("0.01"), rounding=ROUND_HALF_UP
                )
                line_discount = cumulative_discount - allocated_discount
                allocated_discount = cumulative_discount
            else:
                line_discount = Decimal("0.00")
            locked_product = db.execute(
                text(
                    "SELECT product_id, store_id, product_quantity, product_unit_cost FROM product "
                    "WHERE product_id = :id AND store_id = :store_id" + mysql_for_update(db)
                ),
                {"id": product["product_id"], "store_id": store_id},
            ).mappings().first()
            if not locked_product or int(locked_product["product_quantity"] or 0) < entry["quantity"]:
                raise HTTPException(status_code=409, detail=f"Stock changed during checkout for {product['product_name']}.")
            if entry.get("bundle"):
                unit_cost = locked_product["product_unit_cost"]
                if unit_cost is None or entry["line_total"] - line_discount < Decimal(str(unit_cost)) * entry["quantity"]:
                    raise HTTPException(409, "The bundle would sell below current cost. Ask the owner to review its price.")
            sale_result = db.execute(
                text(
                    "INSERT INTO sales (store_id, product_id, sale_quantity, sale_date, sale_transaction_id, "
                    "sale_unit_price, sale_unit_cost, sale_discount_amount, sale_type) "
                    "VALUES (:store_id, :product_id, :quantity, :sale_time, :transaction_id, :price, :unit_cost, :discount, :type)"
                ),
                {
                    "store_id": store_id,
                    "product_id": product["product_id"],
                    "quantity": entry["quantity"],
                    "transaction_id": transaction_id,
                    "price": entry["unit_price"],
                    "unit_cost": locked_product["product_unit_cost"],
                    "discount": line_discount,
                    "sale_time": sale_time,
                    "type": product_sale_type(product, sale_time.date()),
                },
            )
            sale_id = int(sale_result.lastrowid)
            sale_ids.append(sale_id)
            allocate_stock(
                db,
                dict(locked_product),
                entry["quantity"],
                "reduce",
                f"Completed sale #{transaction_id}",
                user_id,
                sales_id=sale_id,
            )
        commit_or_rollback(db)
        return {
            "transaction_id": transaction_id,
            "sales_ids": sale_ids,
            "subtotal": float(subtotal),
            "discount": float(discount),
            "vat_exemption": float(vat_exemption),
            "payment_method": payload.payment_method,
            "total": float(total),
            "message": "Sale completed and stock was deducted from the nearest-expiry batches.",
        }
    except HTTPException:
        db.rollback()
        raise
    except IntegrityError as exc:
        db.rollback()
        if checkout_id is not None:
            previous = previous_checkout(db, store_id, user_id, checkout_id, fingerprint)
            if previous is not None:
                return previous
        logger.exception("Checkout failed")
        raise HTTPException(status_code=503, detail="Checkout failed. Check the SSAI database extension.") from exc
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Checkout failed")
        raise HTTPException(status_code=503, detail="Checkout failed. Check the SSAI database extension.") from exc


@app.get("/api/sales")
def get_sales(
    request: Request,
    limit: int = 50,
    sale_type: SaleType | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    db: Session = Depends(get_db),
) -> list[dict]:
    user = current_user(request, db)
    limit = min(200, max(1, limit))
    if date_from and date_to and date_from > date_to:
        raise HTTPException(status_code=422, detail="The start date must not be after the end date.")
    clauses = ["s.store_id=:store_id"]
    params: dict[str, Any] = {"store_id": int(user["store_id"]), "limit": limit}
    if sale_type:
        clauses.append("s.sale_type=:sale_type")
        params["sale_type"] = sale_type
    if date_from:
        clauses.append("s.sale_date>=:date_from")
        params["date_from"] = datetime.combine(date_from, datetime.min.time())
    if date_to:
        clauses.append("s.sale_date<=:date_to")
        params["date_to"] = datetime.combine(date_to, datetime.max.time())
    return rows(
        db.execute(
            text(
                "SELECT s.sales_id, s.sale_date, s.sale_quantity, s.sale_unit_price, "
                "s.sale_discount_amount, s.sale_transaction_id, s.sale_type, "
                "s.import_batch_id, CASE WHEN s.import_batch_id IS NOT NULL THEN 'history' "
                "WHEN s.sale_transaction_id IS NULL THEN 'legacy' ELSE 'pos' END AS sale_source, "
                "p.product_name, p.product_barcode, t.discount_type, t.total_amount, d.payment_method, "
                "COALESCE(s.sale_quantity,0)*s.sale_unit_price-s.sale_discount_amount AS line_total "
                "FROM sales s JOIN product p ON p.product_id=s.product_id AND p.store_id=s.store_id "
                "LEFT JOIN sale_transaction t ON t.transaction_id=s.sale_transaction_id AND t.store_id=s.store_id "
                "LEFT JOIN checkout_details d ON d.transaction_id=t.transaction_id "
                "WHERE " + " AND ".join(clauses) + " ORDER BY s.sale_date DESC, s.sales_id DESC LIMIT :limit"
            ),
            params,
        )
    )


@app.get("/api/sales/performance")
def get_sales_performance(request: Request, db: Session = Depends(get_db)) -> dict:
    user = current_user(request, db)
    require_owner(user)
    return sales_performance(db, int(user["store_id"]), date.today())


@app.get("/api/sales/best-sellers")
def get_best_sellers(request: Request, db: Session = Depends(get_db)) -> list[dict]:
    user = current_user(request, db)
    start = date.today() - timedelta(days=29)
    return rows(
        db.execute(
            text(
                "SELECT p.product_id, p.product_name, p.product_barcode, "
                "SUM(s.sale_quantity) AS sold_last_30_days "
                "FROM sales s JOIN product p ON p.product_id=s.product_id "
                "WHERE s.store_id=:store_id AND s.sale_date>=:start "
                "GROUP BY p.product_id, p.product_name, p.product_barcode "
                "ORDER BY sold_last_30_days DESC, p.product_name, p.product_id LIMIT 10"
            ),
            {"store_id": int(user["store_id"]), "start": start},
        )
    )


@app.get("/api/sales/product-review")
def product_sales_review(
    request: Request, days: int = 30, db: Session = Depends(get_db),
) -> dict:
    user = current_user(request, db)
    require_owner(user)
    if days not in {7, 30, 90}:
        raise HTTPException(422, "Choose 7, 30, or 90 days.")
    today = philippine_day().date()
    end = today + timedelta(days=1)
    start = end - timedelta(days=days)
    previous = start - timedelta(days=days)
    params = {"store": user["store_id"], "start": start, "previous": previous, "end": end}
    items = rows(db.execute(text("""
        SELECT p.product_id, p.product_name, p.product_category,
               p.product_quantity AS stock,
               COALESCE(s.units,0) AS units, COALESCE(s.prior_units,0) AS prior_units,
               COALESCE(s.revenue,0) AS revenue, COALESCE(s.cost,0) AS cost,
               COALESCE(s.missing_price,0) AS missing_price,
               COALESCE(s.missing_cost,0) AS missing_cost
        FROM product p
        LEFT JOIN (
            SELECT product_id,
                   SUM(CASE WHEN sale_date>=:start THEN sale_quantity ELSE 0 END) AS units,
                   SUM(CASE WHEN sale_date<:start THEN sale_quantity ELSE 0 END) AS prior_units,
                   SUM(CASE WHEN sale_date>=:start THEN
                       sale_quantity*sale_unit_price-COALESCE(sale_discount_amount,0) END) AS revenue,
                   SUM(CASE WHEN sale_date>=:start THEN sale_quantity*sale_unit_cost END) AS cost,
                   SUM(CASE WHEN sale_date>=:start AND sale_unit_price IS NULL THEN 1 ELSE 0 END) AS missing_price,
                   SUM(CASE WHEN sale_date>=:start AND sale_unit_cost IS NULL THEN 1 ELSE 0 END) AS missing_cost
            FROM sales WHERE store_id=:store AND sale_date>=:previous AND sale_date<:end
            GROUP BY product_id
        ) s ON s.product_id=p.product_id
        WHERE p.store_id=:store ORDER BY p.product_name, p.product_id
    """), params))
    return product_review_summary(items, days)


@app.get("/api/public-config")
def public_config() -> dict:
    return {
        "special_discount_rate": DISCOUNT_RATE,
        "self_registration_enabled": PUBLIC_DEMO_SIGNUP or not SESSION_HTTPS_ONLY,
        "registration_new_store_only": PUBLIC_DEMO_SIGNUP,
        "sales_performance_enabled": True,
    }


PHILIPPINE_TIME = timezone(timedelta(hours=8))


def philippine_day():
    return datetime.now(PHILIPPINE_TIME).replace(hour=0, minute=0, second=0, microsecond=0)


@app.get("/api/store/daily-sales-target")
def daily_sales_progress(request: Request, db: Session = Depends(get_db)) -> dict:
    user = current_user(request, db)
    today = philippine_day()
    # Checkout stores naive server-local timestamps.
    start = today.astimezone().replace(tzinfo=None)
    end = (today + timedelta(days=1)).astimezone().replace(tzinfo=None)
    params = {"store": user["store_id"], "day": today.date(), "start": start, "end": end}
    target = db.execute(text("SELECT target_cents FROM daily_sales_target WHERE store_id=:store AND sale_day=:day"), params).scalar()
    summary = db.execute(text("SELECT COUNT(*) AS checkouts, COALESCE(SUM(total_amount),0) AS total FROM sale_transaction WHERE store_id=:store AND created_at>=:start AND created_at<:end"), params).mappings().one()
    return {"day": today.date(), "target_cents": target, "checkouts": summary["checkouts"], "total": float(summary["total"]), "can_edit": user["users_role"] == "owner"}


@app.put("/api/store/daily-sales-target")
def save_daily_sales_target(request: Request, target_cents: int = Query(ge=0, le=1000000000000), db: Session = Depends(get_db)) -> dict:
    require_csrf(request)
    user = current_user(request, db)
    require_owner(user)
    params = {"store": user["store_id"], "day": philippine_day().date(), "target": target_cents}
    upsert = " ON DUPLICATE KEY UPDATE target_cents=VALUES(target_cents)" if db.bind.dialect.name in {"mysql", "mariadb"} else " ON CONFLICT (store_id, sale_day) DO UPDATE SET target_cents=excluded.target_cents"
    db.execute(text("INSERT INTO daily_sales_target(store_id, sale_day, target_cents) VALUES (:store,:day,:target)" + upsert), params)
    commit_or_rollback(db)
    return {"saved": True}


def sales_goal_dates(today: date) -> dict:
    month = today.replace(day=1)
    week = today - timedelta(days=today.weekday())
    return {
        "daily": (today, today + timedelta(days=1)),
        "weekly": (week, week + timedelta(days=7)),
        "monthly": (month, (month + timedelta(days=32)).replace(day=1)),
    }


@app.get("/api/store/goal-overview")
def store_goal_overview(request: Request, db: Session = Depends(get_db)) -> dict:
    user = current_user(request, db)
    now = datetime.now(PHILIPPINE_TIME)
    dates = sales_goal_dates(now.date())
    first_day = now.date() - timedelta(days=89)

    def server_midnight(day):
        return datetime.combine(day, datetime.min.time(), PHILIPPINE_TIME).astimezone().replace(tzinfo=None)

    params = {"store": user["store_id"], "start": server_midnight(first_day),
              "end": server_midnight(dates["daily"][1]), "history": first_day}
    receipts = rows(db.execute(text("""
        SELECT t.created_at, t.total_amount, COALESCE(SUM(s.sale_quantity),0) AS units
        FROM sale_transaction t LEFT JOIN sales s
          ON s.sale_transaction_id=t.transaction_id AND s.store_id=t.store_id
        WHERE t.store_id=:store AND t.created_at>=:start AND t.created_at<:end
        GROUP BY t.transaction_id, t.created_at, t.total_amount
    """), params))
    by_day = {}
    today_hours = [0] * 24
    for receipt in receipts:
        timestamp = receipt["created_at"]
        if isinstance(timestamp, str):
            timestamp = datetime.fromisoformat(timestamp)
        local = timestamp.astimezone(PHILIPPINE_TIME)
        day = local.date()
        summary = by_day.setdefault(day, {"customers": 0, "units": 0, "total": Decimal(0)})
        summary["customers"] += 1
        summary["units"] += int(receipt["units"])
        summary["total"] += Decimal(str(receipt["total_amount"] or 0))
        if day == now.date():
            today_hours[local.hour] += 1
    targets = rows(db.execute(text("""
        SELECT 'daily' AS period, sale_day AS period_start, target_cents
        FROM daily_sales_target WHERE store_id=:store AND sale_day>=:history
        UNION ALL
        SELECT period, period_start, target_cents
        FROM period_sales_target WHERE store_id=:store AND period_start>=:history
        ORDER BY period_start DESC
    """), params))
    history = []
    for row in targets:
        start = as_date(row["period_start"])
        _, end = sales_goal_dates(start)[row["period"]]
        target = int(row["target_cents"])
        total = sum((day["total"] for key, day in by_day.items() if start <= key < end), Decimal(0))
        history.append({"period": row["period"], "start": start, "target_cents": target, "total": total})
    target_by_period = {(row["period"], row["start"]): row["target_cents"] for row in history}
    goals = []
    for period, (start, end) in dates.items():
        target = target_by_period.get((period, start))
        total = sum((day["total"] for key, day in by_day.items() if start <= key < end), Decimal(0))
        midnight = datetime.combine(start, datetime.min.time(), PHILIPPINE_TIME)
        elapsed = (now - midnight).total_seconds()
        part = Decimal(str(elapsed / ((end - start).days * 86400)))
        status = "Set a goal" if target is None else "On track" if total * 100 >= target * part else "Behind"
        goals.append({"period": period, "start": start, "target_cents": target, "total": total, "status": status})
    customers = []
    for offset in range(30):
        day = now.date() - timedelta(days=offset)
        info = by_day.get(day, {"customers": 0, "units": 0, "total": Decimal(0)})
        count = info["customers"]
        customers.append({"day": day, "count": count,
                          "average_spend": round(info["total"] / count, 2) if count else None,
                          "items_per_customer": round(info["units"] / count, 1) if count else None})
    return {"goals": goals, "history": history, "customers": customers, "today_hours": today_hours,
            "can_edit": user["users_role"] == "owner"}


@app.put("/api/store/period-sales-target")
def save_period_sales_target(
    request: Request, period: Literal["weekly", "monthly"],
    target_cents: int = Query(ge=0, le=1000000000000), db: Session = Depends(get_db),
) -> dict:
    require_csrf(request)
    user = current_user(request, db)
    require_owner(user)
    start, _ = sales_goal_dates(philippine_day().date())[period]
    params = {"store": user["store_id"], "period": period, "start": start, "target": target_cents}
    upsert = (" ON DUPLICATE KEY UPDATE target_cents=VALUES(target_cents)"
              if db.bind.dialect.name in {"mysql", "mariadb"}
              else " ON CONFLICT (store_id, period, period_start) DO UPDATE SET target_cents=excluded.target_cents")
    db.execute(text("INSERT INTO period_sales_target(store_id, period, period_start, target_cents) "
                    "VALUES (:store,:period,:start,:target)" + upsert), params)
    commit_or_rollback(db)
    return {"saved": True}


@app.get("/api/dashboard/summary")
def dashboard_summary(request: Request, db: Session = Depends(get_db)) -> dict:
    user = current_user(request, db)
    store_id = int(user["store_id"])
    today = date.today()
    first_day = today - timedelta(days=6)
    sales_rows = rows(
        db.execute(
            text(
                "SELECT DATE(sale_date) AS sale_day, SUM(sale_quantity) AS quantity, "
                "COUNT(*) AS line_count FROM sales WHERE store_id=:store_id AND sale_date>=:start "
                "GROUP BY DATE(sale_date) ORDER BY DATE(sale_date)"
            ),
            {"store_id": store_id, "start": first_day},
        )
    )
    by_day = {as_date(row["sale_day"]): row for row in sales_rows}
    chart = []
    for offset in range(7):
        day = first_day + timedelta(days=offset)
        row = by_day.get(day, {})
        chart.append(
            {
                "date": day.isoformat(),
                "label": day.strftime("%b %d"),
                "quantity": int(row.get("quantity") or 0),
                "orders": int(row.get("line_count") or 0),
            }
        )
    products_count = int(
        db.execute(text("SELECT COUNT(*) FROM product WHERE store_id=:id"), {"id": store_id}).scalar_one()
    )
    stock_total = int(
        db.execute(
            text("SELECT COALESCE(SUM(product_quantity),0) FROM product WHERE store_id=:id"),
            {"id": store_id},
        ).scalar_one()
    )
    return {
        "store_name": db.execute(text("SELECT store_name FROM store WHERE store_id=:id"), {"id": store_id}).scalar_one_or_none(),
        "weekly_sales_quantity": sum(day["quantity"] for day in chart),
        "weekly_sale_lines": sum(day["orders"] for day in chart),
        "products_count": products_count,
        "stock_units": stock_total,
        "chart": chart,
    }


@app.get("/api/ai/items")
def ai_items(
    request: Request,
    status: str | None = None,
    db: Session = Depends(get_db),
) -> dict:
    user = current_user(request, db)
    product_ids = [
        int(row[0])
        for row in db.execute(
            text("SELECT product_id FROM product WHERE store_id=:id ORDER BY product_name"),
            {"id": int(user["store_id"])},
        ).all()
    ]
    items = [get_ai_item(db, int(user["store_id"]), product_id) for product_id in product_ids]
    if status == "blue":
        items = [item for item in items if item["low_stock"]]
    elif status in {"red", "yellow", "green", "unknown", "off_season"}:
        items = [item for item in items if item["status"] == status]
    return {
        "items": items,
        "model": CHRONOS_MODEL if forecast_engine.pipeline is not None else "moving_average_fallback",
        "chronos_loaded": forecast_engine.pipeline is not None,
        "chronos_error": forecast_engine.model_error,
    }


@app.get("/api/ai/items/{product_id}")
def ai_item(product_id: int, request: Request, db: Session = Depends(get_db)) -> dict:
    user = current_user(request, db)
    return get_ai_item(db, int(user["store_id"]), product_id, include_regression=True)


@app.get("/api/ai/evaluation")
def ai_evaluation(request: Request, product_id: int | None = None, db: Session = Depends(get_db)) -> dict:
    user = current_user(request, db)
    require_owner(user)
    store_id = int(user["store_id"])
    today = date.today()
    scope = {"store_id": store_id, "today": today, "product_id": product_id}
    if product_id is None:
        count = db.execute(
            text("SELECT COUNT(*) FROM sales WHERE store_id=:store_id AND sale_date < :today AND sale_quantity > 0"),
            scope,
        ).scalar_one()
        return {
            "status": "select_product",
            "results": [],
            "sales_rows_available": int(count),
            "message": "Select a product to compare forecast accuracy using this store's recorded sales.",
        }

    product_name = db.execute(
        text("SELECT product_name FROM product WHERE store_id=:store_id AND product_id=:product_id"),
        scope,
    ).scalar_one_or_none()
    if product_name is None:
        raise HTTPException(status_code=404, detail="Product not found in this store.")

    last_sale = db.execute(
        text(
            "SELECT MAX(sale_date) FROM sales WHERE store_id=:store_id AND product_id=:product_id "
            "AND sale_date < :today AND sale_quantity > 0"
        ),
        scope,
    ).scalar_one()
    last_date = as_date(last_sale)
    sales = []
    if last_date is not None:
        sales = rows(db.execute(
            text(
                "SELECT DATE(sale_date) AS sale_date, SUM(sale_quantity) AS sale_quantity, COUNT(*) AS row_count "
                "FROM sales WHERE store_id=:store_id AND product_id=:product_id "
                "AND sale_date >= :history_floor AND sale_date < :today AND sale_quantity > 0 "
                "GROUP BY DATE(sale_date) ORDER BY DATE(sale_date)"
            ),
            {**scope, "history_floor": last_date - timedelta(days=364)},
        ))
    first_date = as_date(sales[0]["sale_date"]) if sales else None
    history = daily_series(sales, first_date, last_date) if first_date and last_date else []
    return {
        "product_id": product_id,
        "product_name": product_name,
        "sales_rows_available": sum(int(row["row_count"]) for row in sales),
        **evaluate_forecasts(forecast_engine, history, first_date or today),
    }


@app.get("/api/ai/status")
def ai_status(request: Request, db: Session = Depends(get_db)) -> dict:
    require_owner(current_user(request, db))
    return {"chronos": forecast_engine.readiness()}


@app.get("/api/users")
def get_users(request: Request, db: Session = Depends(get_db)) -> list[dict]:
    user = current_user(request, db)
    require_owner(user)
    return rows(
        db.execute(
            text(
                "SELECT u.users_id, u.users_fname, u.users_lname, u.users_role, "
                "c.cre_username, c.cre_status FROM users u JOIN credential c ON c.users_id=u.users_id "
                "WHERE u.store_id=:store_id ORDER BY u.users_id"
            ),
            {"store_id": int(user["store_id"])},
        )
    )


@app.exception_handler(SQLAlchemyError)
async def sqlalchemy_error_handler(request: Request, exc: SQLAlchemyError) -> JSONResponse:
    logger.exception("Database operation failed", exc_info=exc)
    return JSONResponse(
        status_code=503,
        content={"detail": "Database operation failed. Check MySQL and the SSAI demo extension SQL."},
    )


