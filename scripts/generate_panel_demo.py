"""Write repeatable synthetic files for the panel walkthrough."""
import argparse
import csv
from datetime import date, datetime, timedelta, timezone
from pathlib import Path


ITEMS = (
    ("Pandesal six-pack", "PANEL-BREAD", "Bread", 35, 8),
    ("Frozen chicken portions", "PANEL-FROZEN", "Frozen goods", 145, 6),
    ("Bottled water 500 mL", "PANEL-WATER", "Beverages", 15, 15),
    ("Instant noodles", "PANEL-NOODLES", "Pantry", 18, 12),
    ("Pineapple chunks 227 g", "PANEL-PINEAPPLE", "Pantry", 55, 4),
    ("Plain rice crackers", "PANEL-CRACKERS", "Pantry", 32, 3),
    ("Fruit cocktail 425 g", "PANEL-SEASONAL", "Pantry", 95, 3),
    ("Reusable shopping bag", "PANEL-BAG", "Household", 20, 2),
)


def write_rows(destination, header, records):
    with destination.open("x", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(header)
        writer.writerows(records)


def stock_rows(today: date):
    return (
        ("PANEL-BREAD", 7, "", "", today - timedelta(days=2), 3),
        ("PANEL-BREAD", 9, "", "", today, 3),
        ("PANEL-FROZEN", 12, today + timedelta(days=2), "", "", ""),
        ("PANEL-WATER", 2, today + timedelta(days=180), "", "", ""),
        ("PANEL-NOODLES", 36, today + timedelta(days=150), "", "", ""),
        ("PANEL-PINEAPPLE", 24, today + timedelta(days=4), "", "", ""),
        ("PANEL-CRACKERS", 28, today + timedelta(days=20), "", "", ""),
        ("PANEL-SEASONAL", 10, today + timedelta(days=120), "", "", ""),
        ("PANEL-BAG", 10, "", "yes", "", ""),
    )


def sales_rows(today: date):
    sales = []
    prices = {sku: price for _, sku, _, price, _ in ITEMS}
    for back in range(180, 0, -1):
        day = today - timedelta(days=back)
        units = {"PANEL-WATER": 12 + back % 7, "PANEL-NOODLES": 7 + back % 5, "PANEL-BREAD": 2 + back % 3}
        if back % 7 == 0:
            units["PANEL-FROZEN"] = 2
        if back % 15 == 0:
            units["PANEL-PINEAPPLE"] = 1
        if back > 35 and back % 10 == 0:
            units["PANEL-CRACKERS"] = 2
        if day.month in {11, 12}:
            units["PANEL-SEASONAL"] = 3
        if back > 100 and back % 11 == 0:
            units["PANEL-BAG"] = 1
        sales.extend((day, sku, qty, f"panel-{day}-{sku}", prices[sku]) for sku, qty in units.items())
    return sales


def generate(output: Path, today: date):
    output.mkdir(parents=True, exist_ok=False)
    write_rows(output / "products.csv", ("name", "sku", "category", "quantity", "unit", "price", "low_stock_threshold"),
               ((name, sku, category, 0, "pieces", price, level) for name, sku, category, price, level in ITEMS))
    write_rows(output / "stock.csv", ("barcode", "quantity", "expiry_date", "no_expiry", "manufacturing_date", "shelf_life_days"), stock_rows(today))
    write_rows(output / "sales.csv", ("date", "barcode", "qty_sold", "source_line_id", "unit_price"), sales_rows(today))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="New folder for the generated CSV files.")
    parser.add_argument("--as-of", type=date.fromisoformat,
                        default=datetime.now(timezone(timedelta(hours=8))).date(),
                        help="Manila demo date, in YYYY-MM-DD.")
    args = parser.parse_args()
    generate(args.output, args.as_of)
    print(f"Demo CSVs saved in {args.output}")
