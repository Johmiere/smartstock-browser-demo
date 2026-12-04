"use strict";

(() => {
  const levels = {
    high: { icon: "✓", label: "High" },
    medium: { icon: "~", label: "Medium" },
    low: { icon: "!", label: "Low" },
  };
  const explanations = {
    missing_history: "Too little sales history to assess confidence.",
    all_zero_sales: "Recorded sales were zero throughout the sales history.",
    missing_quantiles: "The forecast is missing its P10–P90 range.",
    invalid_quantiles: "The forecast has an invalid P10–P90 range.",
    zero_p50: "The P50 estimate is zero for the first seven days.",
    thresholds_met: "The inputs meet the thresholds for this confidence level.",
    below_thresholds: "One or more inputs fall outside the Medium confidence thresholds.",
    unavailable: "Confidence inputs are currently unavailable.",
  };
  const ratios = new Intl.NumberFormat("en-PH", { style: "percent", maximumFractionDigits: 4 });
  let data;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }

  const percent = (value) => Number.isFinite(value) ? ratios.format(value) : "Unavailable";
  const days = (value) => Number.isFinite(value) ? value + " days" : "Unavailable";

  function indicator(level, icon, label) {
    const badge = node("span", "confidence-badge");
    badge.dataset.level = level;
    const mark = node("span", "confidence-icon", icon);
    mark.setAttribute("aria-hidden", "true");
    badge.append(mark, document.createTextNode(label));
    return badge;
  }

  function explanation(score, label) {
    const details = node("details", "confidence-explanation");
    const summary = node("summary", null, "How was this calculated?");
    const panel = node("div", "confidence-popover");
    const inputs = node("dl", "confidence-inputs");
    for (const [name, value] of [
      ["P10–P90 range relative to P50", percent(score.relative_width)],
      ["Sales history length", days(score.history_days)],
      ["Bahagi ng days na zero ang sales", percent(score.zero_sales_share)],
    ]) {
      inputs.append(node("dt", null, name), node("dd", null, value));
    }
    panel.append(node("p", null, label + " confidence · First " + (score.forecast_days || 7) + " forecast days"), inputs);
    if (score.thresholds?.high && score.thresholds?.medium) {
      const thresholds = node("ul", "confidence-thresholds");
      for (const level of ["high", "medium"]) {
        const config = score.thresholds[level];
        thresholds.append(node("li", null, levels[level].label + " · Range ≤ " + percent(config.max_relative_width) +
          ", history ≥ " + days(config.min_history_days) + ", zero sales ≤ " + percent(config.max_zero_sales_share)));
      }
      thresholds.append(node("li", null, "Low · Other combinations or missing inputs"));
      panel.append(thresholds);
    }
    panel.append(node("p", null, explanations[score.reason] || explanations.unavailable));
    if (score.reconstructed) {
      panel.append(node("p", null, "Zero-sales share was recalculated using the original draft dates."));
    }
    details.append(summary, panel);
    details.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !details.open) return;
      event.preventDefault();
      event.stopPropagation();
      details.open = false;
      summary.focus();
    });
    return details;
  }

  function badges(score, showManual = true) {
    const group = node("div", "confidence-summary");
    const row = node("div", "confidence-badges");
    const { icon, label } = levels[score.level];
    row.append(indicator("ai", "✦", "AI"), indicator(score.level, icon, label + " confidence"));
    group.append(row, explanation(score, label));
    if (showManual && score.level === "low") {
      group.append(node("p", "confidence-manual", "Review manually"));
    }
    return group;
  }

  function find(scores, id, historyDays) {
    const score = scores?.[id];
    if (score && Object.hasOwn(levels, score.level)) return score;
    return { level: "low", reason: "unavailable", history_days: historyDays };
  }

  document.addEventListener("click", (event) => {
    document.querySelectorAll(".confidence-explanation[open]").forEach((details) => {
      if (!details.contains(event.target)) details.open = false;
    });
  });

  window.smartStockConfidence = {
    async load(api, worksheet) {
      try {
        const response = await api("/api/reorder/confidence");
        data = response.store_id === worksheet.store_id && response.today === worksheet.today ? response : undefined;
      } catch {
        data = undefined;
      }
    },
    forRecommendation(row) {
      return find(data?.recommendations, row.product_id, row.history_days);
    },
    forDraft(row) {
      return find(data?.drafts, row.id, row.snapshot?.history_days);
    },
    badges,
  };
})();
