"""Exercise the consultation fixture on disposable SQLite only."""
from contextlib import closing
from datetime import datetime
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest

from scripts.consultation_demo import DEMO_LABEL, TODAY_BASKETS, checkout_key, seed_consultation_demo
from scripts.run_reorder_trial import configure, seed


class ConsultationDemoTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 12, 3, 1)
        sandbox = TemporaryDirectory()
        self.addCleanup(sandbox.cleanup)
        self.database = Path(sandbox.name) / "trial.sqlite"
        configure(self.database)
        seed(self.database, self.now.date(), "synthetic seed test")

    def authorize_demo(self):
        with closing(sqlite3.connect(self.database)) as db, db:
            db.execute("UPDATE store SET store_name=? WHERE store_id=1", (DEMO_LABEL,))

    def test_skips_normal_store(self):
        self.assertIsNone(seed_consultation_demo(self.database, self.now))

    def test_receipts_batches_and_idempotency(self):
        self.authorize_demo()
        with closing(sqlite3.connect(self.database)) as db:
            stock_other_stores = db.execute("SELECT SUM(product_quantity) FROM product WHERE store_id<>1").fetchone()[0]
        result = seed_consultation_demo(self.database, self.now)
        self.assertEqual(result, {"receipts": 9, "lines": 23})
        self.assertIsNone(seed_consultation_demo(self.database, self.now))
        with closing(sqlite3.connect(self.database)) as db:
            self.assertEqual(db.execute("SELECT SUM(product_quantity) FROM product WHERE store_id<>1").fetchone()[0],
                             stock_other_stores)
            for index, basket in enumerate(TODAY_BASKETS):
                receipt = db.execute("""SELECT transaction_id,subtotal,discount_amount,total_amount
                    FROM sale_transaction WHERE store_id=1 AND checkout_id=?""", (checkout_key(f"today-{index}"),)).fetchone()
                summary = db.execute("""SELECT COUNT(*),SUM(sale_quantity*sale_unit_price),SUM(sale_discount_amount)
                    FROM sales WHERE sale_transaction_id=?""", (receipt[0],)).fetchone()
                self.assertEqual(summary[0], len(basket))
                self.assertAlmostEqual(summary[1], receipt[1])
                self.assertAlmostEqual(summary[2], receipt[2])
                self.assertAlmostEqual(receipt[1] - receipt[2], receipt[3])
            mismatched = db.execute("""SELECT p.product_id FROM product p WHERE p.store_id=1 AND p.product_quantity !=
                COALESCE((SELECT SUM(quantity_remaining) FROM stock_batch WHERE product_id=p.product_id AND store_id=p.store_id),0)""").fetchall()
            self.assertFalse(mismatched)
            sale_types = db.execute("SELECT DISTINCT sale_type FROM sales WHERE store_id=1 AND DATE(sale_date)=?",
                                    (self.now.date().isoformat(),)).fetchall()
            self.assertCountEqual(sale_types, [("general",), ("seasonal",)])

    def test_rolls_back_if_catalogue_incomplete(self):
        self.authorize_demo()
        with closing(sqlite3.connect(self.database)) as db, db:
            db.execute("DELETE FROM product WHERE store_id=1 AND product_barcode='PH-MILO'")
        with self.assertRaisesRegex(RuntimeError, "required synthetic consultation product"):
            seed_consultation_demo(self.database, self.now)
        with closing(sqlite3.connect(self.database)) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM product WHERE product_barcode LIKE 'DEMO-CONS-%'").fetchone()[0], 0)


if __name__ == "__main__":
    unittest.main()
