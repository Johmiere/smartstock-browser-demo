import io
from datetime import date
from unittest import TestCase, main
from unittest.mock import patch

from fastapi import HTTPException
from openpyxl import Workbook
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

from app.services import bundles as b
from app.services.sales_import import parse_file


class ReleaseTests(TestCase):
    def test_defaults(self):
        engine = create_engine("sqlite://")
        with engine.begin() as conn:
            b.migrate_bundles(conn)
        user = {"users_role": "owner", "store_id": 1}
        with Session(engine) as db, patch.object(b, "current_user", return_value=user), patch.object(b, "require_csrf") as csrf:
            self.assertEqual(b.defaults(None, db)["discount"], 10)
            b.save_defaults(b.BundleDefaults(discount=15), None, db)
            csrf.assert_called_once()
            self.assertEqual(b.defaults(None, db)["discount"], 15)
            user["store_id"] = 2
            self.assertEqual(b.defaults(None, db)["discount"], 10)
            user["users_role"] = "staff"
            with self.assertRaises(HTTPException) as ctx:
                b.save_defaults(b.BundleDefaults(discount=5), None, db)
            self.assertEqual(ctx.exception.status_code, 403)

    def test_pairs(self):
        data = [[1, 2, 2]] * 5 + [[3]] * 5
        self.assertEqual(b.pair_evidence(data, 1)[2], dict(combined=5, support=.5, confidence=1, lift=2))
        self.assertFalse(b.pair_evidence(data[1:], 1))
        self.assertFalse(b.pair_evidence(data[:5], 1))

    def test_refresh(self):
        engine = create_engine("sqlite://")
        with engine.begin() as conn:
            conn.execute(text("CREATE TABLE sale_transaction(store_id,transaction_id,created_at)"))
            conn.execute(text("CREATE TABLE sales(store_id,sale_transaction_id,product_id,sale_quantity)"))
            conn.execute(text("INSERT INTO sale_transaction VALUES (4,1,CURRENT_TIMESTAMP)"))
            conn.execute(text("INSERT INTO sales VALUES (4,1,1,1),(4,1,2,1)"))
        with patch.object(b, "SessionLocal", lambda: Session(engine)):
            b.refresh_pairs()
        before = b.basket_counts.cache_info().hits
        b.pair_evidence([[1,2]], 1, 4)
        self.assertEqual(b.basket_counts.cache_info().hits, before + 1)

    def test_excel(self):
        book = Workbook()
        book.active.append(["date", "barcode", "qty_sold"])
        book.active.append([date(2025, 1, 2), "001234", 3])
        book.active.append([None, "001234", 3])
        data = io.BytesIO()
        book.save(data)
        rows, errors = parse_file(data.getvalue(), excel=True)
        self.assertEqual((len(rows), rows[0].barcode, rows[0].quantity), (1, "001234", 3))
        self.assertEqual(errors[0]["line"], 3)


if __name__ == "__main__":
    main()
