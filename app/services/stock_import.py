"""Preview and record batches received from a stock spreadsheet."""
from __future__ import annotations

import csv
import io
from datetime import date
from hashlib import sha256
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas import BatchExpiry
from app.security import current_user, require_csrf, require_owner
from app.services.sales_import import MAX_FILE_BYTES, excel_rows, query_keys


HEADERS = ("barcode", "quantity", "expiry_date", "no_expiry", "manufacturing_date", "shelf_life_days")
MAX_BATCHES = 1000


def migrate_stock_imports(connection):
    connection.execute(text("""
        CREATE TABLE IF NOT EXISTS stock_import_file (
            store_id INTEGER NOT NULL, checksum VARCHAR(64) NOT NULL,
            batch_count INTEGER NOT NULL, imported_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (store_id, checksum)
        )
    """))


def parse_stock_batches(raw: bytes, excel: bool) -> tuple[list[dict], list[dict]]:
    batches, errors = [], []
    try:
        data = excel_rows(raw) if excel else csv.reader(io.StringIO(raw.decode("utf-8-sig")), strict=True)
        fields = [value.strip().lower() for value in next(data, [])]
        while fields and not fields[-1]:
            fields.pop()
        if len(set(fields)) != len(fields) or not {"barcode", "quantity"} <= set(fields) or not set(fields) <= set(HEADERS):
            raise HTTPException(422, "Use the headers from the stock template.")
        for line, values in enumerate(data, start=2):
            if line - 1 > MAX_BATCHES:
                raise HTTPException(413, "Use at most 1,000 batch rows per file.")
            if not any(value.strip() for value in values):
                continue
            try:
                if any(value.strip() for value in values[len(fields):]):
                    raise ValueError("This row has extra values.")
                row = dict(zip(fields, (value.strip() for value in values)))
                barcode = row.get("barcode", "")
                if not barcode or len(barcode) > 50:
                    raise ValueError("Enter a barcode from your product catalog.")
                raw_quantity = row.get("quantity", "")
                if not raw_quantity.isascii() or not raw_quantity.isdecimal() or len(raw_quantity) > 7:
                    raise ValueError("Quantity must be a whole number from 1 to 1,000,000.")
                quantity = int(raw_quantity)
                if not 1 <= quantity <= 1_000_000:
                    raise ValueError("Quantity must be a whole number from 1 to 1,000,000.")
                expiry = BatchExpiry(
                    expiry_date=row.get("expiry_date") or None,
                    manufacturing_date=row.get("manufacturing_date") or None,
                    shelf_life_days=row.get("shelf_life_days") or None,
                    no_expiry=row.get("no_expiry") or False,
                )
                if expiry.expiry_date is not None and expiry.expiry_date < date.today():
                    raise ValueError("Expiry cannot be before today.")
                if expiry.expiry_date is None and not expiry.no_expiry:
                    raise ValueError("Enter expiry information or set no_expiry to yes.")
                batches.append(dict(line=line, barcode=barcode, quantity=quantity,
                                    expiry_date=expiry.expiry_date, no_expiry=expiry.no_expiry))
            except ValidationError as exc:
                errors.append({"line": line, "error": exc.errors(include_url=False)[0]["msg"]})
            except ValueError as exc:
                errors.append({"line": line, "error": str(exc)})
    except (csv.Error, UnicodeDecodeError) as exc:
        raise HTTPException(400, "Use a readable UTF-8 CSV or Excel .xlsx file.") from exc
    return batches, errors


def create_stock_import_router(receive_inventory):
    router = APIRouter(prefix="/api/imports/stock")

    @router.get("/template")
    def template(request: Request, db: Session = Depends(get_db)):
        require_owner(current_user(request, db))
        return Response(
            ",".join(HEADERS) + "\r\n", media_type="text/csv",
            headers={"Content-Disposition": 'attachment; filename="smart-stock-batches-template.csv"'},
        )

    @router.post("")
    def import_batches(
        request: Request, file: Annotated[UploadFile, File()],
        confirmed_checksum: Annotated[str | None, Form(max_length=64)] = None,
        db: Session = Depends(get_db),
    ):
        require_csrf(request)
        user = current_user(request, db)
        require_owner(user)
        store = int(user["store_id"])
        raw = file.file.read(MAX_FILE_BYTES + 1)
        if len(raw) > MAX_FILE_BYTES:
            raise HTTPException(413, "Use a file no larger than 5 MB.")
        checksum = sha256(raw).hexdigest()
        if confirmed_checksum is not None and confirmed_checksum != checksum:
            raise HTTPException(409, "The file changed. Preview it again.")
        params = {"store": store, "checksum": checksum}
        if db.execute(text("SELECT 1 FROM stock_import_file WHERE store_id=:store AND checksum=:checksum"), params).first():
            raise HTTPException(409, "This file was already added to your stock.")
        batches, errors = parse_stock_batches(raw, (file.filename or "").lower().endswith(".xlsx"))
        products = {row["product_barcode"].lower(): row for row in query_keys(
            db,
            "SELECT product_id, product_barcode, product_name FROM product "
            "WHERE store_id=:store_id AND LOWER(product_barcode) IN :keys",
            store, {row["barcode"].lower() for row in batches},
        )}
        valid = []
        for batch in batches:
            product = products.get(batch["barcode"].lower())
            if product is None:
                errors.append({"line": batch["line"], "error": "Add this barcode to Products first."})
            else:
                valid.append({**batch, "product_id": product["product_id"], "name": product["product_name"]})
        if not valid and not errors:
            errors.append({"line": 2, "error": "Include at least one stock batch."})
        result = {"checksum": checksum, "valid_rows": len(valid), "units": sum(row["quantity"] for row in valid),
                  "rows": valid[:25], "errors": sorted(errors, key=lambda row: row["line"]), "imported_rows": 0}
        if confirmed_checksum is None:
            return result
        if errors:
            raise HTTPException(422, "Fix the errors and preview the file again before importing.")
        try:
            db.execute(text("""
                INSERT INTO stock_import_file (store_id, checksum, batch_count) VALUES (:store, :checksum, :count)
            """), {**params, "count": len(valid)})
            for batch in sorted(valid, key=lambda row: (row["product_id"], row["line"])):
                receive_inventory(db, batch["product_id"], store, int(user["users_id"]), batch["quantity"],
                                  batch["expiry_date"], "Received from stock import", no_expiry=batch["no_expiry"])
            db.commit()
        except IntegrityError as exc:
            db.rollback()
            if db.execute(text("SELECT 1 FROM stock_import_file WHERE store_id=:store AND checksum=:checksum"), params).first():
                raise HTTPException(409, "This file was already added to your stock.") from exc
            raise
        except Exception:
            db.rollback()
            raise
        return {**result, "imported_rows": len(valid)}

    return router
