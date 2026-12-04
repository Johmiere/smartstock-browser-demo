from pathlib import Path
import os
import sys
import unittest
from unittest.mock import patch


sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.services.confidence_indicator import enabled, score_confidence, zero_sales_share


def week(low, middle, high):
    return [{"p10": low, "p50": middle, "p90": high} for _ in range(7)]


class ConfidenceIndicatorTests(unittest.TestCase):
    def test_inclusive_threshold_boundaries(self):
        high = score_confidence(week(8, 10, 13), 90, 0.25)
        medium = score_confidence(week(5, 10, 15), 30, 0.5)
        self.assertEqual((high["level"], high["score"], high["relative_width"]), ("high", 3, 0.5))
        self.assertEqual((medium["level"], medium["score"], medium["relative_width"]), ("medium", 2, 1.0))
        self.assertEqual(score_confidence(week(0.18, 0.20, 0.28), 90, 0.25)["level"], "high")
        self.assertEqual(score_confidence(week(5, 10, 15.01), 90, 0.25)["level"], "low")

    def test_each_input_can_lower_confidence(self):
        daily = week(8, 10, 12)
        self.assertEqual(score_confidence(daily, 89, 0.25)["level"], "medium")
        self.assertEqual(score_confidence(daily, 90, 0.26)["level"], "medium")
        self.assertEqual(score_confidence(daily, 29, 0.25)["level"], "low")
        self.assertEqual(score_confidence(daily, 90, 0.51)["level"], "low")
        self.assertEqual(score_confidence(daily, 1, 0)["level"], "low")

    def test_first_week_uses_ratio_of_means(self):
        daily = week(8, 10, 12)
        daily[0] = {"p10": 1, "p50": 2, "p90": 5}
        daily.append({"p10": None, "p50": None, "p90": None})
        score = score_confidence(daily, 100, 0.2)
        self.assertAlmostEqual(score["relative_width"], 28 / 62)
        self.assertEqual(score["forecast_days"], 7)

    def test_zero_median_has_safe_denominator_and_requires_review(self):
        result = score_confidence(week(0, 0, 2), 100, 0.2)
        self.assertEqual((result["level"], result["reason"]), ("low", "zero_p50"))
        self.assertEqual(result["relative_width"], 2_000_000)
        self.assertEqual(score_confidence(week(0, 0, 0), 100, 0.2)["level"], "low")

    def test_all_zero_or_unavailable_history_requires_review(self):
        daily = week(8, 10, 12)
        result = score_confidence(daily, 90, zero_sales_share([0] * 90))
        self.assertEqual((result["level"], result["reason"]), ("low", "all_zero_sales"))
        self.assertEqual(zero_sales_share([0, 2, 0, 1]), 0.5)
        self.assertIsNone(zero_sales_share([]))
        self.assertEqual(score_confidence(daily, 0, None)["reason"], "missing_history")
        self.assertEqual(score_confidence(daily, 100, float("nan"))["reason"], "missing_history")

    def test_missing_or_invalid_quantiles_require_review(self):
        for daily in ([], week(None, 10, None), week(8, 10, 12)[:6]):
            with self.subTest(daily=daily):
                result = score_confidence(daily, 100, 0.2)
                self.assertEqual((result["level"], result["reason"]), ("low", "missing_quantiles"))
                self.assertIsNone(result["relative_width"])

        for daily in (week(12, 10, 13), week(-1, 10, 13), week(8, 10, float("inf"))):
            with self.subTest(daily=daily):
                result = score_confidence(daily, 100, 0.2)
                self.assertEqual((result["level"], result["reason"]), ("low", "invalid_quantiles"))

    def test_flag_defaults_off(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertFalse(enabled())
        with patch.dict(os.environ, {"ENABLE_CONFIDENCE_INDICATOR": "false"}):
            self.assertFalse(enabled())
        with patch.dict(os.environ, {"ENABLE_CONFIDENCE_INDICATOR": "true"}):
            self.assertTrue(enabled())


if __name__ == "__main__":
    unittest.main()
