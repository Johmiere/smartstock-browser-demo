"""Read-only confidence scoring for the existing forecast band."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from decimal import Decimal
from functools import lru_cache
import json
from math import isfinite
import os
from pathlib import Path


CONFIG_PATH = Path(__file__).resolve().parents[1] / "config" / "confidence_indicator.json"
LEVEL_SCORES = {"high": 3, "medium": 2, "low": 1}


@lru_cache(maxsize=1)
def _config() -> dict:
    return json.loads(CONFIG_PATH.read_text(encoding="utf-8"))


def enabled() -> bool:
    return os.getenv("ENABLE_CONFIDENCE_INDICATOR", "false").strip().lower() == "true"


def forecast_days() -> int:
    return _config()["forecast_days"]


def zero_sales_share(history: Sequence[float]) -> float | None:
    return sum(units == 0 for units in history) / len(history) if len(history) else None


def _relative_width(daily: Sequence[Mapping[str, float | None]] | None) -> tuple[float | None, str | None]:
    days = forecast_days()
    if daily is None or len(daily) < days:
        return None, "missing_quantiles"

    bands = []
    for row in daily[:days]:
        if not isinstance(row, Mapping):
            return None, "invalid_quantiles"
        quantiles = tuple(row.get(key) for key in ("p10", "p50", "p90"))
        if any(value is None for value in quantiles):
            return None, "missing_quantiles"
        if any(type(value) not in (int, float) or not isfinite(value) for value in quantiles):
            return None, "invalid_quantiles"
        low, middle, high = quantiles
        if not 0 <= low <= middle <= high:
            return None, "invalid_quantiles"
        bands.append(tuple(Decimal(str(value)) for value in quantiles))

    low, middle, high = (sum(column) for column in zip(*bands))
    # The same day count appears in each mean, so scale only the epsilon floor.
    minimum_total = Decimal(str(_config()["epsilon"])) * days
    width = float((high - low) / max(middle, minimum_total))
    if not isfinite(width):
        return None, "invalid_quantiles"
    return width, "zero_p50" if middle == 0 else None


def score_confidence(
    daily: Sequence[Mapping[str, float | None]] | None,
    history_days: int | None,
    zero_sales_share: float | None,
) -> dict:
    """Compare the first forecast week against the configured evidence thresholds."""
    thresholds = {level: rule.copy() for level, rule in _config()["thresholds"].items()}
    width, reason = _relative_width(daily)
    valid_days = history_days if type(history_days) is int and history_days >= 0 else None
    valid_share = zero_sales_share if type(zero_sales_share) in (int, float) and 0 <= zero_sales_share <= 1 else None

    level = "low"
    if not valid_days or valid_share is None:
        reason = "missing_history"
    elif valid_share == 1:
        reason = "all_zero_sales"
    elif reason is None:
        reason = "below_thresholds"
        for candidate in ("high", "medium"):
            rule = thresholds[candidate]
            if (
                width <= rule["max_relative_width"]
                and valid_days >= rule["min_history_days"]
                and valid_share <= rule["max_zero_sales_share"]
            ):
                level, reason = candidate, "thresholds_met"
                break

    return {
        "level": level,
        "score": LEVEL_SCORES[level],
        "reason": reason,
        "relative_width": width,
        "history_days": valid_days,
        "zero_sales_share": valid_share,
        "forecast_days": forecast_days(),
        "thresholds": thresholds,
    }
