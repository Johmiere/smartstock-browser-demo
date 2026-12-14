from __future__ import annotations

import csv
import io
import json
import re
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from hashlib import sha256
from zipfile import BadZipFile, ZipFile
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from sqlalchemy import bindparam, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.security import current_user, require_csrf, require_owner
from app.services.classification import is_in_season

router = APIRouter(prefix="/api/imports/sales", tags=["sales history"])
SourceType = Literal["partner_pos", "public_benchmark", "test_data", "unspecified"]
PREVIEW_SOURCES = {"public_benchmark", "test_data"}
CSV_HEADER = "date,barcode,qty_sold,source_line_id\r\n"
MAX_FILE_BYTES = 5 * 1024 * 1024
MAX_ROWS = 50_000
BARCODE = re.compile(r"[A-Za-z0-9_-]{3,50}")
SOURCE_ID = re.compile(r"[A-Za-z0-9_.:-]{1,120}")
BATCH_FIELDS = (
    "batch_id, source_type, source_label, imported_rows, duplicate_rows, "
    "skipped_rows, period_start, period_end, unique_products, units, file_sha256, imported_at"
)
INSERT_SALE = text(
    "INSERT INTO sales (store_id, product_id, sale_quantity, sale_date, "
    "sale_unit_price, sale_discount_amount, sale_type, import_batch_id, import_line_key) "
    "VALUES (:store_id, :product_id, :quantity, :sale_time, :unit_price, 0, :sale_type, :batch_id, :line_key)"
)


@dataclass(frozen=True)
class SalesRow:
    line: int
    sale_time: datetime
    barcode: str
    quantity: int
    source_line_id: str
    product_name: str = ""
    unit_price: Decimal | None = None


def parse_row(line: int, row: dict[str, str | None], today: date, date_format: str = "iso") -> SalesRow:
    date_text = (row["date"] or "").strip()
    try:
        try:
            sale_time = datetime.fromisoformat(date_text.replace("Z", "+00:00"))
        except ValueError:
            formats = {"mdy": "%m/%d/%Y", "dmy": "%d/%m/%Y"}
            if date_format not in formats:
                raise
            sale_time = datetime.strptime(date_text, formats[date_format])
        if sale_time.tzinfo is not None:
            sale_time = sale_time.astimezone().replace(tzinfo=None)
    except (ValueError, OverflowError) as exc:
        raise ValueError("Use YYYY-MM-DD or choose the matching slash-date format.") from exc
    if not date(1970, 1, 2) <= sale_time.date() <= today:
        raise ValueError("Use a historical sale date from 1970-01-02 through today.")
    barcode = (row.get("barcode") or "").strip()
    name = (row.get("product_name") or "").strip()
    if not name and not BARCODE.fullmatch(barcode):
        raise ValueError("Use the barcode text from the product catalog, including leading zeros.")
    quantity = (row["qty_sold"] or "").strip()
    if not quantity.isascii() or not quantity.isdecimal() or len(quantity) > 7 or not 1 <= int(quantity) <= 1_000_000:
        raise ValueError("Enter a whole quantity from 1 to 1,000,000.")
    source_line_id = (row.get("source_line_id") or "").strip()
    if source_line_id and not SOURCE_ID.fullmatch(source_line_id):
        raise ValueError("Use an anonymous source line ID with letters, numbers, dots, dashes, underscores, or colons.")
    price = (row.get("unit_price") or "").strip()
    unit_price = None
    if price:
        try:
            unit_price = Decimal(price)
            if not unit_price.is_finite() or not 0 <= unit_price <= Decimal("99999999.99"):
                raise ValueError
            if unit_price != unit_price.quantize(Decimal("0.01")):
                raise ValueError
        except (ValueError, InvalidOperation) as exc:
            raise ValueError("Enter a valid unit price with up to two decimal places.") from exc
    return SalesRow(line, sale_time.replace(microsecond=0), barcode, int(quantity), source_line_id, name, unit_price)


HEADER_ALIASES = {
    "date": {"date", "date sold", "sale date", "petsa"},
    "barcode": {"barcode", "sku", "item code", "product code"},
    "product_name": {"product name", "item name", "product", "item", "name"},
    "qty_sold": {"qty sold", "quantity sold", "qty", "quantity", "bilang"},
    "source_line_id": {"source line id", "line id"},
    "unit_price": {"unit price", "price", "presyo"},
}


def sales_columns(headers: list[str], mapping: dict[str, str] | None = None) -> list[str]:
    mapping = mapping or {}
    lookup = {header.strip().casefold(): field for field, header in mapping.items()}
    available = {header.strip().casefold() for header in headers}
    if len(lookup) != len(mapping) or not lookup.keys() <= available:
        raise HTTPException(400, "Match each field to a different column name from the file.")
    fields = []
    for raw in headers:
        normalized = re.sub(r"[_-]+", " ", raw.strip().lower())
        normalized = " ".join(normalized.split())
        inferred = next((target for target, labels in HEADER_ALIASES.items() if normalized in labels), normalized)
        fields.append(lookup.get(raw.strip().casefold(), inferred if inferred not in mapping else normalized + " (unmapped)"))
    if len(set(fields)) != len(fields) or not {"date", "qty_sold"}.issubset(fields) or not (
        {"barcode", "product_name"} & set(fields)
    ):
        raise HTTPException(400, "Use unique columns for sale date, quantity, and barcode or product name.")
    return fields


def excel_rows(raw: bytes):
    from openpyxl import load_workbook
    from openpyxl.utils.exceptions import InvalidFileException

    try:
        with ZipFile(io.BytesIO(raw)) as archive:
            if sum(entry.file_size for entry in archive.infolist()) > 32 * 1024 * 1024:
                raise HTTPException(413, "The Excel workbook expands beyond 32 MB.")
        book = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
        try:
            sheet = book.worksheets[0]
            if sheet.max_column and sheet.max_column > 120:
                raise HTTPException(400, "Keep the sales worksheet to at most 120 columns.")
            for values in sheet.iter_rows(max_col=sheet.max_column or 120, values_only=True):
                yield [value.isoformat() if isinstance(value, (date, datetime)) else
                       str(value) if value is not None else "" for value in values]
        finally:
            book.close()
    except (BadZipFile, InvalidFileException, KeyError, ValueError, IndexError) as exc:
        raise HTTPException(400, "Use a readable Excel .xlsx workbook.") from exc


def parse_file(raw: bytes, *, excel: bool = False, date_format: str = "iso", mapping: dict[str, str] | None = None) -> tuple[list[SalesRow], list[dict]]:
    try:
        data = excel_rows(raw) if excel else csv.reader(io.StringIO(raw.decode("utf-8-sig"), newline=""), strict=True)
    except UnicodeDecodeError as exc:
        raise HTTPException(400, "Use a UTF-8 CSV or Excel .xlsx file.") from exc
    accepted, errors = [], []
    today = date.today()
    try:
        headers = next(data, [])
        while headers and not headers[-1].strip():
            headers.pop()
        fields = sales_columns(headers, mapping)
        for line, values in enumerate(data, start=2):
            if line - 1 > MAX_ROWS:
                raise HTTPException(413, f"Include at most {MAX_ROWS:,} rows per file.")
            if not any(value.strip() for value in values):
                continue
            try:
                if len(values) > len(fields) and any(value.strip() for value in values[len(fields):]):
                    raise ValueError("The row has more values than the header.")
                row = dict(zip(fields, values))
                if not row.get("date") or not row.get("qty_sold"):
                    raise ValueError("A sale date and quantity are required.")
                accepted.append(parse_row(line, row, today, date_format))
            except ValueError as exc:
                errors.append({"line": line, "error": str(exc)})
    except csv.Error as exc:
        raise HTTPException(400, "Malformed CSV. Check separators and quotes.") from exc
    return accepted, errors


def query_keys(db: Session, sql: str, store_id: int, keys: set[str]) -> list[dict]:
    query = text(sql).bindparams(bindparam("keys", expanding=True))
    values = sorted(keys)
    return [
        dict(row)
        for offset in range(0, len(values), 500)
        for row in db.execute(query, {"store_id": store_id, "keys": values[offset : offset + 500]}).mappings()
    ]


def import_rows(
    db: Session, store_id: int, source_type: SourceType, label: str, parsed: list[SalesRow], errors: list[dict]
) -> tuple[list[dict], int]:
    products = {
        row["product_barcode"].lower(): row
        for row in query_keys(
            db,
            "SELECT product_barcode, product_id, season_start_month, season_end_month FROM product "
            "WHERE store_id=:store_id AND LOWER(product_barcode) IN :keys",
            store_id,
            {row.barcode.lower() for row in parsed},
        )
    }
    products_by_name = {}
    for product in query_keys(
        db,
        "SELECT product_name, product_id, season_start_month, season_end_month FROM product "
        "WHERE store_id=:store_id AND LOWER(TRIM(product_name)) IN :keys",
        store_id,
        {row.product_name.lower() for row in parsed if row.product_name},
    ):
        products_by_name.setdefault(product["product_name"].strip().lower(), []).append(product)
    existing = {}
    line_keys = {
        row.source_line_id: sha256(f"{source_type}\0{label.casefold()}\0{row.source_line_id}".encode()).hexdigest()
        for row in parsed
        if row.source_line_id
    }
    if source_type not in PREVIEW_SOURCES:
        existing = {
            row["import_line_key"]: row
            for row in query_keys(
                db,
                "SELECT import_line_key, product_id, sale_date AS sale_time, sale_quantity AS quantity "
                "FROM sales WHERE store_id=:store_id AND import_line_key IN :keys",
                store_id,
                set(line_keys.values()),
            )
        }

    candidates = []
    seen = {}
    conflicts = set()
    duplicate_count = 0
    for row in parsed:
        product = products.get(row.barcode.lower())
        if product is None:
            matches = products_by_name.get(row.product_name.lower(), [])
            if len(matches) != 1:
                error = "More than one product has this name. Use its barcode." if matches else "No matching barcode or product name in this store."
                errors.append({"line": row.line, "error": error})
                continue
            product = matches[0]
        key = line_keys.get(row.source_line_id)
        record = {
            "line": row.line,
            "store_id": store_id,
            "product_id": int(product["product_id"]),
            "sale_time": row.sale_time,
            "quantity": row.quantity,
            "unit_price": str(row.unit_price) if row.unit_price is not None else None,
            "sale_type": "seasonal" if is_in_season(
                product["season_start_month"], product["season_end_month"], row.sale_time.month
            ) else "general",
            "line_key": key,
        }
        if key and (prior := existing.get(key) or seen.get(key)) is not None:
            prior_time = prior["sale_time"]
            if isinstance(prior_time, str):
                prior_time = datetime.fromisoformat(prior_time)
            prior_values = (prior["product_id"], prior_time, prior["quantity"])
            if prior_values == (record["product_id"], row.sale_time, row.quantity):
                duplicate_count += 1
            else:
                if key in seen:
                    conflicts.add(key)
                errors.append({"line": row.line, "error": "The same source line ID has different sale details."})
            continue
        if key:
            seen[key] = record
        candidates.append(record)
    errors.extend(
        {"line": row["line"], "error": "Another row in this file uses this source line ID with different sale details."}
        for row in candidates if row["line_key"] in conflicts
    )
    return [row for row in candidates if row["line_key"] not in conflicts], duplicate_count


@router.get("")
def list_imports(request: Request, db: Session = Depends(get_db)) -> dict:
    user = current_user(request, db)
    require_owner(user)
    batches = db.execute(
        text(f"SELECT {BATCH_FIELDS} FROM sales_import_batch WHERE store_id=:store_id "
             "ORDER BY batch_id DESC LIMIT 50"),
        {"store_id": int(user["store_id"])},
    ).mappings()
    return {"batches": [dict(batch) for batch in batches]}


@router.get("/template")
def import_template(request: Request, db: Session = Depends(get_db)) -> Response:
    require_owner(current_user(request, db))
    return Response(
        content=CSV_HEADER, media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="smart-stock-sales-template.csv"'},
    )


@router.post("")
def import_sales(
    request: Request,
    file: Annotated[UploadFile, File()],
    source_type: Annotated[SourceType, Form()] = "unspecified",
    source_label: Annotated[str, Form(max_length=120)] = "",
    preview_only: Annotated[bool, Form()] = False,
    date_format: Annotated[Literal["iso", "mdy", "dmy"], Form()] = "iso",
    column_mapping: Annotated[str, Form(max_length=1500)] = "{}",
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    require_csrf(request)
    user = current_user(request, db)
    require_owner(user)
    store_id = int(user["store_id"])
    source_label = " ".join(source_label.split())
    if source_type != "unspecified" and not source_label:
        raise HTTPException(422, "Enter a name for this data source.")
    if not preview_only and source_type in PREVIEW_SOURCES:
        raise HTTPException(422, "Use Preview for benchmark and test files. This prevents mixing them with store sales.")

    raw = file.file.read(MAX_FILE_BYTES + 1)
    if len(raw) > MAX_FILE_BYTES:
        raise HTTPException(413, "Use a CSV or Excel file no larger than 5 MB.")
    file_checksum = sha256(raw).hexdigest()
    existing = db.execute(
        text(f"SELECT {BATCH_FIELDS} FROM sales_import_batch WHERE store_id=:store_id AND file_sha256=:checksum"),
        {"store_id": store_id, "checksum": file_checksum},
    ).mappings().first()
    if existing and source_type not in PREVIEW_SOURCES:
        return {
            "batch_id": existing["batch_id"], "preview_only": preview_only,
            "imported_rows": 0, "valid_rows": 0, "errors": [], "duplicate_rows": existing["imported_rows"] + existing["duplicate_rows"],
            "skipped_rows": existing["skipped_rows"], "period_start": existing["period_start"],
            "period_end": existing["period_end"], "units": 0, "unique_products": 0,
            "note": "This exact file is already in the store history. No rows were added.",
        }

    try:
        mapping = json.loads(column_mapping)
        if not isinstance(mapping, dict) or not mapping.keys() <= HEADER_ALIASES.keys() or not all(
            isinstance(value, str) and value.strip() for value in mapping.values()
        ):
            raise ValueError
    except ValueError as exc:
        raise HTTPException(422, "Enter valid column names for the fields you want to match.") from exc
    parsed, errors = parse_file(raw, excel=(file.filename or "").lower().endswith(".xlsx"),
                                date_format=date_format, mapping=mapping)
    records, duplicate_count = import_rows(db, store_id, source_type, source_label, parsed, errors)
    errors.sort(key=lambda item: item["line"])
    days = [row["sale_time"].date() for row in records]
    summary = {
        "period_start": min(days, default=None), "period_end": max(days, default=None),
        "unique_products": len({row["product_id"] for row in records}),
        "units": sum(row["quantity"] for row in records),
        "skipped_rows": len(errors), "duplicate_rows": duplicate_count,
    }
    span = (max(days) - min(days)).days + 1 if days else 0
    summary["forecast_reliability"] = "Good" if span >= 90 else "Fair" if span >= 28 else "Low"
    batch_id = None
    if records and not preview_only:
        try:
            batch = db.execute(text(
                "INSERT INTO sales_import_batch (store_id, imported_by, source_type, source_label, file_sha256, "
                "imported_rows, duplicate_rows, skipped_rows, period_start, period_end, unique_products, units) "
                "VALUES (:store_id, :imported_by, :source_type, :source_label, :checksum, "
                ":imported_rows, :duplicate_rows, :skipped_rows, :period_start, :period_end, :unique_products, :units)"
            ), {
                **summary, "store_id": store_id, "imported_by": int(user["users_id"]), "source_type": source_type,
                "source_label": source_label or None, "checksum": file_checksum, "imported_rows": len(records),
            })
            batch_id = int(batch.lastrowid)
            for offset in range(0, len(records), 500):
                db.execute(INSERT_SALE, [{**row, "batch_id": batch_id} for row in records[offset : offset + 500]])
            db.commit()
        except IntegrityError as exc:
            db.rollback()
            raise HTTPException(409, "The catalog or import history changed. Preview the file again before importing.") from exc
    return {
        **summary, "batch_id": batch_id, "preview_only": preview_only, "valid_rows": len(records),
        "imported_rows": 0 if preview_only else len(records), "errors": errors[:100],
        "note": "Preview complete. No records were added." if preview_only else
        "Historical quantities add sales evidence. They leave current stock, prices, and POS receipts alone.",
    }
