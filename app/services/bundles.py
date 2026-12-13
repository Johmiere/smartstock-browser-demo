"""Store-scoped bundle suggestions and checkout records."""
from collections import Counter
import asyncio
import logging
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from itertools import combinations
from decimal import Decimal, ROUND_CEILING, ROUND_HALF_UP
from secrets import token_hex
from statistics import median

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from app.database import get_db, SessionLocal
from app.security import current_user, require_csrf, require_owner
from app.services.classification import product_season


router = APIRouter(prefix="/api/bundles")
CENT = Decimal("0.01")
PREFIX = "BUNDLE-"


def store_today():
    return datetime.now(timezone(timedelta(hours=8))).date()


def migrate_bundles(connection):
    connection.execute(text("""
        CREATE TABLE IF NOT EXISTS bundle_defaults (
            store_id INTEGER PRIMARY KEY, discount INTEGER NOT NULL
        )
    """))
    connection.execute(text("""
        CREATE TABLE IF NOT EXISTS store_bundle (
            barcode VARCHAR(32) PRIMARY KEY, store_id INTEGER NOT NULL,
            first_product INTEGER NOT NULL, second_product INTEGER NOT NULL,
            first_price DECIMAL(12,2) NOT NULL, second_price DECIMAL(12,2) NOT NULL,
            end_date DATE NOT NULL, unit_limit INTEGER NOT NULL, units_sold INTEGER NOT NULL DEFAULT 0,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    """))
    connection.execute(text("""
        CREATE TABLE IF NOT EXISTS bundle_sale (
            transaction_id INTEGER NOT NULL, barcode VARCHAR(32) NOT NULL, store_id INTEGER NOT NULL,
            quantity INTEGER NOT NULL, recorded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (transaction_id, barcode)
        )
    """))


class BundleDefaults(BaseModel):
    discount: int = Field(ge=1, le=50)


@router.get("/defaults")
def defaults(request: Request, db: Session = Depends(get_db)):
    user = current_user(request, db)
    require_owner(user)
    value = db.execute(text("SELECT discount FROM bundle_defaults WHERE store_id=:id"),
                       {"id": user["store_id"]}).scalar()
    return {"discount": value or 10}


@router.post("/defaults")
def save_defaults(payload: BundleDefaults, request: Request, db: Session = Depends(get_db)):
    require_csrf(request)
    user = current_user(request, db)
    require_owner(user)
    params = {"id": user["store_id"], "discount": payload.discount}
    db.execute(text("DELETE FROM bundle_defaults WHERE store_id=:id"), {"id": user["store_id"]})
    db.execute(text("INSERT INTO bundle_defaults(store_id,discount) VALUES (:id,:discount)"), params)
    db.commit()
    return {"discount": payload.discount}


@lru_cache(maxsize=8)
def basket_counts(store_id, snapshot):
    # An exact basket snapshot invalidates counts on sales, resets and expiry of history.
    counts, pairs = Counter(), Counter()
    for ids in snapshot:
        counts.update(ids)
        pairs.update(combinations(ids, 2))
    return counts, pairs


def snapshot_of(baskets):
    return tuple(sorted(tuple(sorted(set(ids))) for ids in baskets))


def pair_evidence(baskets, target_id, store_id=None):
    snapshot = snapshot_of(baskets)
    counts, pairs = basket_counts(store_id, snapshot)
    total = len(snapshot)
    result = {}
    for pair, count in pairs.items():
        if target_id not in pair or count < 5:
            continue
        other = pair[1] if pair[0] == target_id else pair[0]
        lift = count * total / (counts[target_id] * counts[other])
        if lift > 1:
            result[other] = {"combined": count, "support": count / total,
                             "confidence": count / counts[target_id], "lift": lift}
    return result


def refresh_pairs():
    with SessionLocal() as db:
        stores = db.execute(text("SELECT DISTINCT store_id FROM sale_transaction")).scalars().all()
        for store in stores:
            baskets, _ = recent_baskets(db, store)
            basket_counts(store, snapshot_of(baskets))


async def nightly_pairs():
    manila = timezone(timedelta(hours=8))
    while True:
        now = datetime.now(manila)
        run = now.replace(hour=2, minute=0, second=0, microsecond=0)
        if run <= now:
            run += timedelta(days=1)
        await asyncio.sleep((run - now).total_seconds())
        try:
            await asyncio.to_thread(refresh_pairs)
        except Exception:
            logging.getLogger(__name__).exception("Bundle refresh failed. Requests still calculate current pairs.")


def bundle_prices(first, second, discount):
    items = [first, second]
    if any(item["product_unit_cost"] is None for item in items):
        raise HTTPException(422, "Set a purchase cost for both products in Products.")
    costs = [Decimal(str(item["product_unit_cost"])) for item in items]
    regular = sum(Decimal(str(item["product_price"] or 0)) for item in items)
    floor = sum(costs)
    price = max((floor).quantize(Decimal(1), rounding=ROUND_CEILING),
                (regular * (1 - Decimal(discount) / 100)).quantize(Decimal(1), rounding=ROUND_HALF_UP))
    if price >= regular:
        raise HTTPException(422, "These products cannot be discounted without going below cost.")
    surplus = price - floor
    first_price = costs[0] + (surplus / 2).quantize(CENT, rounding=ROUND_HALF_UP)
    return first_price, price - first_price


def fetch_products(db, store_id, product_ids=None):
    query = """
        SELECT p.product_id, p.store_id, p.product_name, p.product_category, p.product_quantity,
               p.product_price, p.product_unit_cost, p.season_start_month, p.season_end_month,
               COALESCE((
                   SELECT SUM(b.quantity_remaining) FROM stock_batch b
                   WHERE b.store_id=p.store_id AND b.product_id=p.product_id AND b.quantity_remaining>0
                     AND (b.expiry_date IS NULL OR b.expiry_date>=:today)
               ),0) AS sellable
        FROM product p WHERE p.store_id=:store
    """
    params = {"store": store_id, "today": store_today()}
    if product_ids is not None:
        statement = text(query + " AND p.product_id IN :ids").bindparams(bindparam("ids", expanding=True))
        params["ids"] = product_ids
    else:
        statement = text(query)
    return list(db.execute(statement, params).mappings())


def recent_baskets(db, store_id):
    records = db.execute(text("""
        SELECT s.sale_transaction_id, s.product_id, SUM(s.sale_quantity) AS units
        FROM sales s JOIN sale_transaction t ON t.transaction_id=s.sale_transaction_id AND t.store_id=s.store_id
        WHERE s.store_id=:store AND t.created_at>=:start
        GROUP BY s.sale_transaction_id, s.product_id
    """), {"store": store_id, "start": store_today() - timedelta(days=179)}).mappings()
    baskets = {}
    volumes = Counter()
    for row in records:
        baskets.setdefault(row["sale_transaction_id"], set()).add(row["product_id"])
        volumes[row["product_id"]] += int(row["units"])
    return baskets.values(), volumes


@router.get("/partners/{product_id}")
def partners(product_id: int, request: Request, db: Session = Depends(get_db)):
    user = current_user(request, db)
    require_owner(user)
    items = fetch_products(db, user["store_id"])
    target = next((item for item in items if item["product_id"] == product_id), None)
    if target is None:
        raise HTTPException(404, "Product not found.")
    baskets, volumes = recent_baskets(db, user["store_id"])
    evidence = pair_evidence(baskets, product_id, user["store_id"])
    category = (target["product_category"] or "").strip().lower()
    candidates = []
    fast_threshold = median(volumes.values()) if volumes else 0
    for item in items:
        other = item["product_id"]
        if other == product_id or item["sellable"] <= 0 or not volumes[other] or volumes[other] < fast_threshold:
            continue
        if product_season(item["season_start_month"], item["season_end_month"], store_today().month) == "off_season":
            continue
        if other not in evidence and (item["product_category"] or "").strip().lower() != category:
            continue
        try:
            price = sum(bundle_prices(target, item, 10))
        except HTTPException:
            price = None
        facts = evidence.get(other)
        candidates.append({
            "product_id": other, "name": item["product_name"], "stock": item["sellable"],
            "price": price, "regular_price": Decimal(str(target["product_price"] or 0)) + Decimal(str(item["product_price"] or 0)),
            "cost": (Decimal(str(target["product_unit_cost"])) + Decimal(str(item["product_unit_cost"])))
                if target["product_unit_cost"] is not None and item["product_unit_cost"] is not None else None,
            "combined": facts["combined"] if facts else None, "lift": facts["lift"] if facts else None,
            "support": facts["support"] if facts else None,
            "confidence": facts["confidence"] if facts else None,
            "units": volumes[other],
        })
    candidates.sort(key=lambda item: (-(item["lift"] or 0), -item["units"], item["name"]))
    return {"name": target["product_name"], "stock": target["sellable"], "partners": candidates[:4]}


class BundleRequest(BaseModel):
    product_id: int = Field(gt=0)
    partner_id: int = Field(gt=0)
    discount: int = Field(default=10, ge=1, le=50)
    unit_limit: int = Field(default=20, ge=1, le=1000)
    end_date: date


@router.post("")
def create_bundle(payload: BundleRequest, request: Request, db: Session = Depends(get_db)):
    require_csrf(request)
    user = current_user(request, db)
    require_owner(user)
    if payload.end_date < store_today() or payload.product_id == payload.partner_id:
        raise HTTPException(422, "Choose two different products and an end date from today onward.")
    items = {item["product_id"]: item for item in fetch_products(db, user["store_id"], (payload.product_id, payload.partner_id))}
    first, second = items.get(payload.product_id), items.get(payload.partner_id)
    if first is None or second is None or min(first["sellable"], second["sellable"]) < 1:
        raise HTTPException(409, "Both products need stock available for sale.")
    first_price, second_price = bundle_prices(first, second, payload.discount)
    barcode = PREFIX + token_hex(8).upper()
    db.execute(text("""
        INSERT INTO store_bundle (barcode, store_id, first_product, second_product, first_price, second_price, end_date, unit_limit)
        VALUES (:barcode, :store, :first, :second, :first_price, :second_price, :end_date, :limit)
    """), {"barcode": barcode, "store": user["store_id"], "first": payload.product_id, "second": payload.partner_id,
           "first_price": str(first_price), "second_price": str(second_price), "end_date": payload.end_date,
           "limit": payload.unit_limit})
    db.commit()
    return {"barcode": barcode, "price": first_price + second_price}


def get_bundle(db, store_id, barcode):
    bundle = db.execute(text("""
        SELECT barcode, first_product, second_product, first_price, second_price, unit_limit, units_sold
        FROM store_bundle WHERE store_id=:store AND barcode=:barcode AND end_date>=:today AND units_sold<unit_limit
    """), {"store": store_id, "barcode": barcode, "today": store_today()}).mappings().first()
    if not bundle:
        return None
    products = {item["product_id"]: item for item in fetch_products(db, store_id, (bundle["first_product"], bundle["second_product"]))}
    first, second = products.get(bundle["first_product"]), products.get(bundle["second_product"])
    if first is None or second is None:
        return None
    prices = [Decimal(str(bundle["first_price"])), Decimal(str(bundle["second_price"]))]
    stock = min(bundle["unit_limit"] - bundle["units_sold"], first["sellable"], second["sellable"])
    return {"barcode": bundle["barcode"], "items": (first, second), "prices": prices, "stock": stock}


def record_bundle_sale(db, store_id, transaction_id, barcode, quantity, now):
    params = {"store": store_id, "transaction": transaction_id, "barcode": barcode,
              "qty": quantity, "today": now.date(), "now": now}
    saved = db.execute(text("""
        UPDATE store_bundle SET units_sold=units_sold+:qty
        WHERE store_id=:store AND barcode=:barcode AND end_date>=:today AND units_sold+:qty<=unit_limit
    """), params)
    if saved.rowcount != 1:
        raise HTTPException(409, "Bundle limit or end date reached.")
    db.execute(text("""
        INSERT INTO bundle_sale (transaction_id, barcode, store_id, quantity, recorded_at)
        VALUES (:transaction, :barcode, :store, :qty, :now)
    """), params)


@router.get("")
def available_bundles(request: Request, db: Session = Depends(get_db)):
    user = current_user(request, db)
    active = list(db.execute(text("""
        SELECT barcode, first_product, second_product, first_price, second_price, unit_limit, units_sold
        FROM store_bundle WHERE store_id=:store AND end_date>=:today AND units_sold<unit_limit
        ORDER BY end_date, barcode
    """), {"store": user["store_id"], "today": store_today()}).mappings())
    product_ids = sorted({row[key] for row in active for key in ("first_product", "second_product")})
    if not product_ids:
        return []
    products = {row["product_id"]: row for row in fetch_products(db, user["store_id"], product_ids)}
    result = []
    for row in active:
        first, second = products.get(row["first_product"]), products.get(row["second_product"])
        if first is None or second is None:
            continue
        sellable = min(first["sellable"], second["sellable"], row["unit_limit"] - row["units_sold"])
        if sellable > 0:
            result.append({"barcode": row["barcode"], "name": first["product_name"] + " + " + second["product_name"],
                           "price": Decimal(str(row["first_price"])) + Decimal(str(row["second_price"])),
                           "stock": sellable})
    return result


@router.get("/review")
def review_bundles(request: Request, db: Session = Depends(get_db)):
    user = current_user(request, db)
    require_owner(user)
    return [dict(row) for row in db.execute(text("""
        SELECT b.barcode, p.product_name, b.units_sold, b.unit_limit, b.end_date,
               CASE WHEN b.created_at<:week_ago AND b.units_sold=0 THEN 1 ELSE 0 END AS review_price
        FROM store_bundle b JOIN product p ON p.product_id=b.first_product AND p.store_id=b.store_id
        WHERE b.store_id=:store AND b.end_date>=:today
        ORDER BY b.created_at DESC LIMIT 50
    """), {"store": user["store_id"], "today": store_today(),
           "week_ago": store_today() - timedelta(days=7)}).mappings()]


@router.get("/summary")
def bundle_summary(request: Request, db: Session = Depends(get_db)):
    user = current_user(request, db)
    require_owner(user)
    result = db.execute(text("""
        SELECT COALESCE(SUM(s.quantity),0) AS bundles_sold,
               COALESCE(SUM(s.quantity * b.first_price),0) AS recovery_sales
        FROM bundle_sale s JOIN store_bundle b ON b.barcode=s.barcode AND b.store_id=s.store_id
        WHERE s.store_id=:store AND s.recorded_at>=:start
    """), {"store": user["store_id"], "start": store_today().replace(day=1)}).mappings().one()
    return dict(result)
