"""Fill the synthetic Bayanihan Mart demo with traceable POS and stock examples."""
from contextlib import closing
from datetime import datetime, time, timedelta
from decimal import Decimal, ROUND_HALF_UP
import sqlite3
from uuid import NAMESPACE_URL, uuid5

from app.services.classification import is_in_season


DEMO_STORE = 1
DEMO_OWNER = 1
DEMO_LABEL = "Bayanihan Mart (Synthetic Demo)"
TODAY_BASKETS = (
    (("PH-MILO", 3), ("PH-LM-CANTON", 1), ("PH-PIATTOS", 2)),
    (("PH-NESCAFE", 2), ("PH-SKYFLAKES", 3), ("PH-CENTURY", 1)),
    (("PH-CREAM", 1), ("PH-DM-PASTA", 1), ("PH-MAGGI", 2)),
    (("PH-MILO", 2), ("PH-CREAMO", 2), ("PH-BEAR", 1)),
    (("PH-GT-WHITE", 3), ("PH-MAGGI", 2), ("PH-LM-CHICKEN", 2)),
    (("PH-C2-APPLE", 2), ("PH-PIATTOS", 2), ("PH-ARGENTINA", 1)),
    (("PH-MILO", 2), ("PH-DATUPUTI", 1), ("PH-NOVA", 1)),
)
SLOW_PRODUCTS = (
    ("DEMO-CONS-CRACKERS", "Demo · Whole Wheat Crackers 200 g", "Snacks", 28, 21, 124, 2, 18),
    ("DEMO-CONS-COFFEE", "Demo · Black Coffee 20 sachets", "Beverages", 80, 62, 96, 4, 11),
)


def checkout_key(scenario):
    return str(uuid5(NAMESPACE_URL, f"smartstock-consultation-v1:{scenario}"))


def movement(db, product_id, kind, quantity, previous, remaining, note, stamp, batch_id, sale_id=None):
    db.execute(
        """INSERT INTO stock_movement (
            product_id,store_id,users_id,movement_type,quantity,previous_quantity,new_quantity,
            notes,batch_id,sales_id,movement_date
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
        (product_id, DEMO_STORE, DEMO_OWNER, kind, quantity, previous, remaining, note, batch_id, sale_id, stamp),
    )


def receive(db, product_id, quantity, expiry, stamp):
    previous = db.execute(
        "SELECT product_quantity FROM product WHERE store_id=? AND product_id=?", (DEMO_STORE, product_id)
    ).fetchone()[0]
    batch_id = db.execute(
        """INSERT INTO stock_batch (
            product_id,store_id,quantity_received,quantity_remaining,expiry_date,received_at,notes,created_by
        ) VALUES (?,?,?,?,?,?,?,?)""",
        (product_id, DEMO_STORE, quantity, quantity, expiry, stamp, "Synthetic consultation delivery", DEMO_OWNER),
    ).lastrowid
    db.execute("UPDATE product SET product_quantity=? WHERE store_id=? AND product_id=?",
               (previous + quantity, DEMO_STORE, product_id))
    movement(db, product_id, "add", quantity, previous, previous + quantity, "Synthetic consultation delivery",
             stamp, batch_id)


def sellable_batches(db, product_id, occurred_at, stamp):
    return db.execute(
        """SELECT batch_id,quantity_remaining FROM stock_batch
            WHERE store_id=? AND product_id=? AND quantity_remaining>0
            AND (expiry_date IS NULL OR expiry_date>=?) AND received_at<=?
            ORDER BY expiry_date IS NULL, expiry_date, received_at, batch_id""",
        (DEMO_STORE, product_id, occurred_at.date().isoformat(), stamp),
    ).fetchall()


def complete_basket(db, scenario, basket, occurred_at, discount_type="none", configured_discount=Decimal("0.20")):
    stamp = occurred_at.isoformat(sep=" ", timespec="seconds")
    daily_sales = []
    for sku, quantity in basket:
        product = db.execute(
            """SELECT product_id,product_quantity,product_price,product_unit_cost,season_start_month,season_end_month
                FROM product WHERE store_id=? AND product_barcode=?""",
            (DEMO_STORE, sku),
        ).fetchone()
        if not product:
            raise RuntimeError("A required synthetic consultation product is missing.")
        batches = sellable_batches(db, product[0], occurred_at, stamp)
        shortfall = quantity - sum(batch[1] for batch in batches)
        if shortfall > 0:
            delivery_stamp = (occurred_at - timedelta(seconds=1)).isoformat(sep=" ", timespec="seconds")
            receive(db, product[0], shortfall, (occurred_at.date() + timedelta(days=90)).isoformat(),
                    delivery_stamp)
            product = (product[0], product[1] + shortfall, *product[2:])
            batches = sellable_batches(db, product[0], occurred_at, stamp)
        daily_sales.append((product, quantity, batches))

    subtotal = sum(Decimal(str(product[2])) * quantity for product, quantity, _ in daily_sales)
    discount_rate = configured_discount if discount_type in {"senior", "pwd"} else Decimal(0)
    discount_total = (subtotal * discount_rate).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    receipt = db.execute(
        """INSERT INTO sale_transaction (
            store_id,users_id,subtotal,discount_type,discount_reference,discount_amount,total_amount,created_at,checkout_id
        ) VALUES (?,?,?,?,?,?,?,?,?)""",
        (DEMO_STORE, DEMO_OWNER, str(subtotal), discount_type, "Synthetic receipt" if discount_total else None,
         str(discount_total), str(subtotal - discount_total), stamp, checkout_key(scenario)),
    ).lastrowid
    month = occurred_at.month
    gross = allocated_discount = Decimal(0)
    for product, quantity, batches in daily_sales:
        product_id, on_hand, price, cost, start, end = product
        gross += Decimal(str(price)) * quantity
        discounted = ((gross / subtotal) * discount_total).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP) if subtotal else Decimal(0)
        line_discount = discounted - allocated_discount
        allocated_discount = discounted
        in_season = is_in_season(start, end, month)
        sale_id = db.execute(
            """INSERT INTO sales (
                store_id,product_id,sale_quantity,sale_date,sale_transaction_id,sale_unit_price,sale_unit_cost,
                sale_discount_amount,sale_type
            ) VALUES (?,?,?,?,?,?,?,?,?)""",
            (DEMO_STORE, product_id, quantity, stamp, receipt, price, cost, str(line_discount),
             "seasonal" if in_season else "general"),
        ).lastrowid
        remaining = quantity
        for batch_id, available in batches:
            if remaining == 0:
                break
            taken = min(remaining, available)
            db.execute("UPDATE stock_batch SET quantity_remaining=? WHERE store_id=? AND batch_id=?",
                       (available - taken, DEMO_STORE, batch_id))
            movement(db, product_id, "reduce", taken, on_hand, on_hand - taken,
                     f"Synthetic consultation sale #{receipt}", stamp, batch_id, sale_id)
            remaining -= taken
            on_hand -= taken
        db.execute("UPDATE product SET product_quantity=? WHERE store_id=? AND product_id=?",
                   (on_hand, DEMO_STORE, product_id))
    return len(daily_sales)


def seed_consultation_demo(database, now: datetime, configured_discount=Decimal("0.20")):
    """Seed exactly once on a fresh, identified synthetic database."""
    with closing(sqlite3.connect(database)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        if not db.execute(
            "SELECT 1 FROM store WHERE store_id=? AND store_name=? AND store_location='Synthetic branch'",
            (DEMO_STORE, DEMO_LABEL),
        ).fetchone():
            return None
        if db.execute("SELECT 1 FROM sale_transaction WHERE store_id=? AND checkout_id=?",
                      (DEMO_STORE, checkout_key("today-0"))).fetchone():
            return None

        day = now.date()
        received = day - timedelta(days=58)
        lines = 0
        for sku, name, category, price, cost, stock, sold, days_since_sale in SLOW_PRODUCTS:
            product_id = db.execute(
                """INSERT INTO product (
                    store_id,product_name,product_barcode,product_quantity,product_date_added,product_category,
                    product_unit,product_price,product_unit_cost,reorder_level,supplier_lead_time_days,
                    safety_stock_units,reorder_supplier
                ) VALUES (?,?,?,0,?,?,'pieces',?,?,8,4,2,'Demo Grocery Distributor')""",
                (DEMO_STORE, name, sku, received.isoformat(), category, price, cost),
            ).lastrowid
            receive(db, product_id, stock + sold, (day + timedelta(days=100)).isoformat(),
                    datetime.combine(received, time(8)).isoformat(sep=" "))
            lines += complete_basket(db, sku, ((sku, sold),),
                                     datetime.combine(day - timedelta(days=days_since_sale), time(12)))

        near_expiry = db.execute("SELECT product_id FROM product WHERE store_id=? AND product_barcode=?",
                                 (DEMO_STORE, "PH-CHUCKIE")).fetchone()
        if near_expiry:
            received_at = datetime.combine(day, time()).isoformat(sep=" ")
            receive(db, near_expiry[0], 24, (day + timedelta(days=21)).isoformat(), received_at)

        start = datetime.combine(day, time())
        spacing = (now - start) / (len(TODAY_BASKETS) + 1)
        for index, basket in enumerate(TODAY_BASKETS):
            lines += complete_basket(db, f"today-{index}", basket, start + spacing * (index + 1),
                                     "senior" if index == 3 else "none", configured_discount)
        return {"receipts": len(TODAY_BASKETS) + len(SLOW_PRODUCTS), "lines": lines}
