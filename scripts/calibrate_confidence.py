"""Replay seven-day forecasts from a SQLite snapshot and report errors by confidence."""

from __future__ import annotations

import argparse
import csv
import sqlite3
import subprocess
import sys
from collections import defaultdict
from contextlib import closing
from dataclasses import dataclass, field
from datetime import date, timedelta
from pathlib import Path


LEVELS = ("high", "medium", "low", "unavailable")
COLORS = {"high": "#15803d", "medium": "#b45309", "low": "#b91c1c", "unavailable": "#475569"}
HISTORY_DAYS = 365  # Match the Suggested Purchase Orders history window.


@dataclass
class Bucket:
    weeks: int = 0
    sku_branches: set[tuple[int, int]] = field(default_factory=set)
    days: int = 0
    absolute_error: float = 0
    actual_units: float = 0

    def record(self, sku_branch, daily, actual):
        self.weeks += 1
        self.sku_branches.add(sku_branch)
        for row, units in zip(daily, actual):
            self.absolute_error += abs(units - row["p50"])
            self.actual_units += units
            self.days += 1

    def summary(self):
        return {
            "forecast_weeks": self.weeks,
            "sku_branch_pairs": len(self.sku_branches),
            "evaluated_days": self.days,
            "mae_units": round(self.absolute_error / self.days, 4) if self.days else None,
            "wape_percent": round(100 * self.absolute_error / self.actual_units, 4) if self.actual_units else None,
        }


def read_snapshot(database: Path, start: date, as_of: date, limit: int | None):
    database = database.resolve(strict=True)
    if Path(f"{database}-wal").exists():
        raise ValueError("Use a standalone SQLite backup with no pending WAL file.")

    with closing(sqlite3.connect(f"{database.as_uri()}?mode=ro&immutable=1", uri=True)) as db:
        products = db.execute(
            "SELECT store_id, product_id, DATE(product_date_added) "
            "FROM product ORDER BY store_id, product_id LIMIT ?",
            (limit if limit is not None else -1,),
        ).fetchall()
        selected = {(store, product) for store, product, _ in products}
        observed = defaultdict(dict)
        for store, product, day, units in db.execute(
            "SELECT store_id, product_id, DATE(sale_date), SUM(sale_quantity) "
            "FROM sales WHERE sale_date >= ? AND sale_date < ? "
            "GROUP BY store_id, product_id, DATE(sale_date)",
            (start.isoformat(), as_of.isoformat()),
        ):
            if day and (store, product) in selected:
                observed[store, product][date.fromisoformat(day)] = float(units or 0)
    return products, observed


def replay(products, observed, cutoffs, engine, horizon, score_confidence, zero_sales_share):
    buckets = {level: Bucket() for level in LEVELS}
    for store, product, added in products:
        key = (store, product)
        by_day = observed[key]
        for cutoff in cutoffs:
            oldest = cutoff - timedelta(days=HISTORY_DAYS)
            first_sale = min((day for day in by_day if oldest <= day < cutoff), default=cutoff)
            first = max(oldest, min(date.fromisoformat(added) if added else cutoff, first_sale))
            if first >= cutoff:
                continue
            history = [by_day.get(first + timedelta(days=offset), 0) for offset in range((cutoff - first).days)]
            points = engine.daily_quantiles(history, horizon)
            if not points or len(points) != horizon:
                buckets["unavailable"].record(key, (), ())
                continue

            daily = [dict(p10=round(low, 2), p50=round(middle, 2), p90=round(high, 2)) for low, middle, high in points]
            result = score_confidence(daily, len(history), zero_sales_share(history))
            actual = [by_day.get(cutoff + timedelta(days=offset), 0) for offset in range(horizon)]
            buckets[result["level"]].record(key, daily, actual)
    return buckets


def render_png(csv_path: Path, png_path: Path):
    from PIL import Image, ImageDraw, ImageFont

    with csv_path.open(encoding="utf-8", newline="") as stream:
        rows = list(csv.DictReader(stream))

    image = Image.new("RGB", (1040, 540), "#f8fafc")
    draw = ImageDraw.Draw(image)
    title = ImageFont.load_default(size=31)
    label = ImageFont.load_default(size=18)
    small = ImageFont.load_default(size=15)
    draw.text((36, 24), "Forecast confidence calibration", "#0f172a", font=title)
    draw.text(
        (36, 72),
        f"{rows[0]['source'].replace('-', ' ').title()} data | {rows[0]['holdout_days']}-day holdouts | Before {rows[0]['as_of']}",
        "#475569", font=label,
    )

    for column, (heading, metric, suffix) in enumerate((
        ("MAE (units per day)", "mae_units", ""),
        ("WAPE (percent)", "wape_percent", "%"),
    )):
        left = 36 + column * 495
        draw.rounded_rectangle((left, 111, left + 473, 429), radius=14, fill="white", outline="#cbd5e1", width=2)
        draw.text((left + 16, 127), heading, "#0f172a", font=label)
        scale = max((float(row[metric]) for row in rows if row[metric]), default=0) or 1
        for index, row in enumerate(rows):
            level = row["confidence"]
            y = 171 + index * 59
            name = "No band" if level == "unavailable" else level.capitalize()
            draw.text((left + 16, y), name, COLORS[level], font=label)
            draw.text((left + 16, y + 22), f"{row['forecast_weeks']} weeks", "#475569", font=small)
            if row[metric]:
                value = float(row[metric])
                width = round(226 * value / scale)
                if width:
                    draw.rounded_rectangle((left + 126, y + 6, left + 126 + width, y + 19), radius=4, fill=COLORS[level])
                draw.text((left + 361, y + 1), f"{value:.2f}{suffix}", "#0f172a", font=label)
            else:
                draw.text((left + 126, y + 1), "N/A", "#475569", font=label)

    notes = (
        "Lower error is better. The two metrics have separate scales.",
        "No-band forecasts count toward coverage. WAPE is undefined when total recorded sales are zero.",
        "Weeks are SKU-by-branch forecast windows. Missing sales records count as zero recorded sales.",
    )
    for index, note in enumerate(notes):
        draw.text((36, 449 + 22 * index), note, "#475569", font=small)
    with png_path.open("xb") as stream:
        image.save(stream, format="PNG")


def positive_int(text: str):
    value = int(text)
    if value < 1:
        raise argparse.ArgumentTypeError("Enter an integer greater than zero.")
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--render-png", nargs=2, type=Path, help=argparse.SUPPRESS)
    parser.add_argument("--database", type=Path, help="A standalone SQLite backup with the product and sales tables.")
    parser.add_argument("--model", type=Path, help="A downloaded local Chronos-Bolt model directory.")
    parser.add_argument("--output-dir", type=Path)
    parser.add_argument("--png-python", type=Path, help="Python with Pillow if the Chronos environment lacks it.")
    parser.add_argument("--as-of", type=date.fromisoformat, default=date.today(), help="Exclusive end of the holdouts (YYYY-MM-DD).")
    parser.add_argument("--weeks", type=positive_int, default=4, help="Number of non-overlapping holdout weeks per SKU and branch.")
    parser.add_argument("--limit", type=positive_int, help="Limit the report to the first N SKU and branch pairs for a smoke test.")
    parser.add_argument("--source", choices=("synthetic", "store-export", "unspecified"), default="unspecified")
    args = parser.parse_args()
    if args.render_png:
        render_png(*args.render_png)
        return

    if not all((args.database, args.model, args.output_dir)):
        parser.error("--database, --model, and --output-dir are required.")
    if args.as_of > date.today():
        parser.error("--as-of must be today or earlier so future dates do not count as recorded sales.")
    if not args.database.is_file() or not (args.model / "config.json").is_file():
        parser.error("Provide an existing SQLite file and local Chronos model directory with config.json.")
    csv_path = args.output_dir / "confidence-calibration.csv"
    png_path = args.output_dir / "confidence-calibration.png"
    if csv_path.exists() or png_path.exists():
        parser.error("Choose another --output-dir to keep existing reports intact.")
    png_python = args.png_python.resolve() if args.png_python else sys.executable
    if subprocess.run([str(png_python), "-B", "-c", "from PIL import Image"], check=False).returncode:
        parser.error("The PNG renderer needs Pillow. Point --png-python to a Python environment that includes it.")

    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from app.services.confidence_indicator import forecast_days, score_confidence, zero_sales_share
    from app.services.forecasting import ForecastEngine

    engine = ForecastEngine()
    engine.load(True, str(args.model.resolve()), "cpu")
    if engine.readiness()["status"] != "ready":
        parser.error("Chronos did not load. Check the local model and the Chronos Python environment.")

    horizon = forecast_days()
    cutoff_start = args.as_of - timedelta(days=args.weeks * horizon)
    cutoffs = [cutoff_start + timedelta(days=week * horizon) for week in range(args.weeks)]
    products, observed = read_snapshot(args.database, cutoff_start - timedelta(days=HISTORY_DAYS), args.as_of, args.limit)
    buckets = replay(products, observed, cutoffs, engine, horizon, score_confidence, zero_sales_share)
    rows = [
        {
            "confidence": level,
            "source": args.source,
            "as_of": args.as_of.isoformat(),
            "holdout_days": horizon,
            **bucket.summary(),
        }
        for level, bucket in buckets.items()
    ]
    args.output_dir.mkdir(parents=True, exist_ok=True)
    with csv_path.open("x", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    subprocess.run([str(png_python), "-B", str(Path(__file__).resolve()), "--render-png", str(csv_path), str(png_path)], check=True)
    print(f"Evaluated {sum(row['evaluated_days'] for row in rows)} SKU-and-branch forecast days.")
    print(csv_path.resolve())
    print(png_path.resolve())


if __name__ == "__main__":
    main()
