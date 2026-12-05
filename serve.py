from contextlib import closing
from datetime import date, datetime, timedelta
from decimal import Decimal
import logging
import os
from pathlib import Path
import secrets
import sqlite3

from fastapi.testclient import TestClient
import uvicorn


host = os.environ["RENDER_EXTERNAL_HOSTNAME"]
workspace = Path(__file__).resolve().parent
csv_path = workspace / "demo-sales.csv"
database = workspace / "demo.sqlite"

from scripts.run_reorder_trial import configure, seed
from scripts.consultation_demo import seed_consultation_demo

render_groq_key = os.getenv("GROQ_API_KEY", "").strip()
enable_render_groq = (
    os.getenv("LLM_PROVIDER", "").lower().strip() == "groq"
    and os.getenv("GROQ_INVENTORY_CONTEXT", "").lower().strip() == "true"
    and bool(render_groq_key)
)
configure(database)
if enable_render_groq:
    os.environ.update(LLM_PROVIDER="groq", GROQ_API_KEY=render_groq_key, GROQ_INVENTORY_CONTEXT="true")
os.environ.update(
    SESSION_HTTPS_ONLY="true",
    SESSION_SECRET=os.getenv("SMARTSTOCK_SESSION_SECRET") or secrets.token_urlsafe(48),
    CHRONOS_ENABLED="false",
    APP_ALLOWED_HOSTS=host,
    ENABLE_PUBLIC_DEMO_SIGNUP="true",
    ENABLE_ADAPTIVE_NAVIGATION="true",
    ENABLE_CONFIDENCE_INDICATOR="true",
    DEFENSE_GROQ_ROUTE="false",

)
from app.core import DISCOUNT_RATE
from app.database import engine
from app.main import app, account_admin
from app.security import hash_password
from app.services.reorder import metadata

demo_email = os.environ["SMARTSTOCK_OWNER_EMAIL"].strip().lower()
demo_password = os.environ["SMARTSTOCK_OWNER_PASSWORD"]
if "@" not in demo_email or not 12 <= len(demo_password.encode("utf-8")) <= 72:
    raise RuntimeError("Set a valid Owner email and an initial password of 12 to 72 bytes.")
with closing(sqlite3.connect(database)) as db:
    initialized = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='credential'").fetchone()
if not initialized:
    seed(database, date.today(), hash_password(demo_password))
    with closing(sqlite3.connect(database)) as db, db:
        db.execute("UPDATE store SET store_name=? WHERE store_id=1", ("Bayanihan Mart (Synthetic Demo)",))
        db.execute("UPDATE credential SET cre_status=0 WHERE users_id<>1")
        db.execute("UPDATE credential SET cre_username=? WHERE users_id=1", (demo_email,))
metadata.create_all(engine)
with engine.begin() as connection:
    account_admin.migrate(connection)

if not initialized:
    with closing(TestClient(app, base_url=f"https://{host}")) as client:
        def csrf():
            token = client.get("/api/auth/csrf").raise_for_status().json()["csrf_token"]
            return {"X-CSRF-Token": token}
        client.post("/api/auth/login", headers=csrf(), json={"email": demo_email, "password": demo_password}).raise_for_status()
        batches = client.get("/api/imports/sales").raise_for_status().json()["batches"]
        if not any(batch["source_label"] == "Bayanihan Mart synthetic CSV" for batch in batches):
            saved = client.post(
                "/api/imports/sales",
                headers=csrf(),
                data={"source_type": "unspecified", "source_label": "Bayanihan Mart synthetic CSV"},
                files={"file": (csv_path.name, csv_path.read_bytes(), "text/csv")},
            ).raise_for_status().json()
            if saved["imported_rows"] != 20_147 or saved["errors"]:
                raise RuntimeError("The synthetic history did not match the demo CSV.")
        seeded = seed_consultation_demo(database, datetime.now(), Decimal(str(DISCOUNT_RATE)))
        if seeded:
            drafts = client.post("/api/reorder/drafts", headers=csrf()).raise_for_status().json()["created"]
            worksheet = client.get("/api/reorder").raise_for_status().json()
            performance = client.get("/api/sales/performance").raise_for_status().json()["current"]
            if not drafts or not worksheet["recommendations"] or not performance["sale_lines"]:
                raise RuntimeError("The synthetic consultation demo did not produce its expected records.")
            logging.getLogger("ssai").info(
                "Synthetic consultation demo verified: sample POS receipts=%d, sale lines=%d, "
                "current period recorded lines=%d, recommendations=%d, new pending drafts=%d, forecast methods=%s.",
                seeded["receipts"], seeded["lines"], performance["sale_lines"], len(worksheet["recommendations"]),
                drafts, ", ".join(sorted({item["method"] for item in worksheet["recommendations"]})),
            )

with closing(sqlite3.connect(database)) as db, db:
    if db.execute("SELECT 1 FROM store WHERE store_id=1 AND store_name=?",
                  ("Bayanihan Mart (Synthetic Demo)",)).fetchone():
        added = (date.today() - timedelta(days=45)).isoformat()
        for barcode, name, quantity, price, product_added, batch_note in (
            ("DEMO-DEADSTOCK-01", "Demo · Unsold plain rice crackers", 24, 35,
             (date.today() - timedelta(days=90)).isoformat(), "Synthetic deadstock review example"),
            ("DEMO-SLOW-01", "Demo · Oat crackers", 48, 32, added, "Synthetic slow-moving demo"),
            ("DEMO-SLOW-02", "Demo · Chamomile tea", 32, 75, added, "Synthetic slow-moving demo"),
            ("DEMO-SLOW-03", "Demo · Tomato paste", 18, 28, added, "Synthetic slow-moving demo"),
        ):
            product = db.execute(
                "INSERT INTO product (store_id,product_name,product_barcode,product_quantity,"
                "product_date_added,product_category,product_unit,product_price,reorder_level) "
                "VALUES (1,?,?,?,?,'Food','pieces',?,5) "
                "ON CONFLICT(store_id,product_barcode) DO NOTHING",
                (name, barcode, quantity, product_added, price),
            )
            if product.rowcount:
                db.execute(
                    "INSERT INTO stock_batch (product_id,store_id,quantity_received,quantity_remaining,"
                    "received_at,notes,created_by) VALUES (?,1,?,?,?,?,1)",
                    (product.lastrowid, quantity, quantity, product_added, batch_note),
                )

# Preserve sales linked by product ID after importing the legacy demo SKUs.
with closing(sqlite3.connect(database)) as db, db:
    for old_sku, gtin, name in (
        ("PH-LM-CANTON", "4807770270055", "Lucky Me! Pancit Canton Original 60 g"),
        ("PH-555-SARD", "0748485200019", "555 Sardines in Tomato Sauce Easy Open 155 g"),
    ):
        db.execute(
            "UPDATE OR IGNORE product SET product_barcode=?, product_name=? "
            "WHERE product_barcode=? AND store_id IN "
            "(SELECT store_id FROM store WHERE store_id=1 AND store_name=?)",
            (gtin, name, old_sku, "Bayanihan Mart (Synthetic Demo)"),
        )

try:
    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", "8000")), proxy_headers=True,
                forwarded_allow_ips="*", access_log=False)
finally:
    engine.dispose()


