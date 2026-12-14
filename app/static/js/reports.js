"use strict";

async function loadSalesPerformance() {
  const byId = (id) => document.getElementById("sales-performance" + id);
  const panel = byId("");
  if (!panel || currentUser.role !== "owner") return;
  panel.hidden = false;
  const status = byId("-message");
  showMessage(status, "Loading recorded POS sales…");
  try {
    const { current, previous, weeks, days } = await api("/api/sales/performance");
    const metrics = [["revenue", "Sales after discounts"]];
    const dateFormat = new Intl.DateTimeFormat("en-PH", { month: "short", day: "numeric", timeZone: "UTC" });
    const dateLabel = (date) => dateFormat.format(new Date(date + "T00:00:00Z"));
    const range = ({ start, end }) => dateLabel(start) + " – " + dateLabel(end);
    const amount = (value) => value == null ? "Cost needed" : productPriceLabel(value);
    const element = (tag, text, className) => {
      const node = document.createElement(tag);
      if (text) node.textContent = text;
      if (className) node.className = className;
      return node;
    };
    byId("-dates").textContent = current.start + " to " + current.end +
      " compared with " + previous.start + " to " + previous.end;
    byId("-totals").replaceChildren(...metrics.map(([key, label]) => {
      const card = element("article", "", "performance-total");
      let comparison = "Previous period " + amount(previous[key]);
      if (current[key] != null && previous[key] != null) {
        const change = Math.round((Number(current[key]) - Number(previous[key])) * 100) / 100;
        comparison = (change > 0 ? "Up " : change < 0 ? "Down " : "No change · ") +
          (change ? productPriceLabel(Math.abs(change)) + " · " : "") + comparison;
      }
      card.append(element("h4", label), element("strong", amount(current[key])), element("p", comparison));
      return card;
    }));

    const max = Math.max(1, ...weeks.flatMap((week) => metrics.map(([key]) => Math.abs(Number(week[key])))));
    byId("-weeks").replaceChildren(...weeks.map((week) => {
      const card = element("section", "", "performance-week");
      card.append(element("h5", range(week)));
      for (const [key, label] of metrics) {
        const value = week[key];
        const row = element("div", "", "performance-series performance-" + key);
        row.append(element("span", label), element("strong", amount(value)));
        const meter = document.createElement("meter");
        meter.max = max;
        meter.value = Math.abs(Number(value));
        meter.hidden = value == null;
        meter.setAttribute("aria-hidden", "true");
        row.append(meter);
        card.append(row);
      }
      return card;
    }));
    buildTable(byId("-days"), ["Date", "Units sold", ...metrics.map(([, label]) => label)],
      days.map((day) => [day.date, day.units_sold, ...metrics.map(([key]) => amount(day[key]))]));
    byId("-result").hidden = false;
    showMessage(status, current.sale_lines ? "" : "No POS checkout sales were recorded in this period.");
  } catch (error) {
    showMessage(status, error.status === 404 ? "Restart Smart Stock to load the updated sales report." : error.message, "error");
  }
}

function weeklyHoldoutErrors(folds, series, methods) {
  return folds.map((fold) => {
    const days = series.filter((row) => row.date >= fold.test_from && row.date <= fold.test_through);
    const scores = Object.fromEntries(methods.map(({ method }) => {
      const valid = days.filter((row) => Number.isFinite(row.actual) && Number.isFinite(row[method]));
      const mean = valid.length
        ? valid.reduce((total, row) => total + Math.abs(row.actual - row[method]), 0) / valid.length
        : null;
      return [method, mean];
    }));
    return { date: fold.test_from, ...scores };
  });
}

function createForecastTrend(panel, number) {
  const canvas = panel.querySelector("canvas");
  let weeks = [];
  let methods = [];
  const dates = new Intl.DateTimeFormat("en-PH", { month: "short", day: "numeric", timeZone: "UTC" });

  function draw() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!weeks.length || !width || !height) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    context.scale(density, density);
    const style = getComputedStyle(panel);
    const left = 42;
    const right = width - 16;
    const top = 12;
    const bottom = height - 29;
    const ceiling = Math.max(0.1, ...weeks.flatMap((row) => methods.map(({ method }) => row[method] ?? 0)));
    const x = (i) => weeks.length > 1 ? left + i * (right - left) / (weeks.length - 1) : (left + right) / 2;
    const y = (value) => bottom - value / ceiling * (bottom - top);
    context.font = "11px " + style.fontFamily;
    context.fillStyle = style.getPropertyValue("--muted").trim() || "#64748b";
    context.strokeStyle = style.getPropertyValue("--line").trim() || "#cbd5e1";
    context.textAlign = "right";
    for (let i = 0; i <= 4; i++) {
      const value = ceiling * i / 4;
      const position = y(value);
      context.beginPath();
      context.moveTo(left, position);
      context.lineTo(right, position);
      context.stroke();
      context.fillText(number(value), left - 8, position + 4);
    }
    const labelInterval = Math.max(1, Math.ceil(weeks.length / Math.max(2, Math.floor(width / 83))));
    weeks.forEach((row, index) => {
      if (index % labelInterval && index !== weeks.length - 1) return;
      if (index !== weeks.length - 1 && weeks.length - 1 - index < labelInterval) return;
      context.textAlign = index === weeks.length - 1 ? "right" : index ? "center" : "left";
      context.fillText(dates.format(new Date(row.date + "T00:00:00Z")), x(index), height - 8);
    });
    methods.forEach(({ method, best }, index) => {
      const legend = document.querySelector('#evaluation-trend-legend [data-series="' + index + '"]');
      if (legend) legend.style.setProperty("--series-color", seriesColor(index));
      context.strokeStyle = seriesColor(index);
      context.fillStyle = context.strokeStyle;
      context.lineWidth = best ? 3 : 2;
      context.lineJoin = "round";
      context.setLineDash(best ? [] : [5, 4]);
      context.beginPath();
      let hasPrevious = false;
      weeks.forEach((row, index) => {
        const value = row[method];
        if (!Number.isFinite(value)) {
          hasPrevious = false;
          return;
        }
        if (hasPrevious) context.lineTo(x(index), y(value));
        else context.moveTo(x(index), y(value));
        hasPrevious = true;
      });
      context.stroke();
      context.setLineDash([]);
      weeks.forEach((row, index) => {
        if (!Number.isFinite(row[method])) return;
        context.beginPath();
        context.arc(x(index), y(row[method]), 3, 0, Math.PI * 2);
        context.fill();
      });
    });
  }

  function seriesColor(index) {
    const palette = document.documentElement.dataset.theme === "dark"
      ? ["#c0a4ff", "#5dd0c0", "#f9b964", "#79bfff", "#ff8cba"]
      : ["#643ab7", "#087b68", "#a85c13", "#225cb7", "#a42b66"];
    return palette[index % palette.length];
  }

  if (typeof ResizeObserver === "function") new ResizeObserver(draw).observe(canvas);
  if (typeof MutationObserver === "function") new MutationObserver(draw).observe(document.documentElement, {
    attributes: true, attributeFilter: ["data-theme"],
  });
  return function render(data, selectedMethods) {
    weeks = weeklyHoldoutErrors(data.folds, data.series, selectedMethods);
    methods = selectedMethods;
    panel.hidden = !weeks.length || !methods.length;
    if (panel.hidden) return;
    document.getElementById("evaluation-trend-legend").replaceChildren(...methods.map((method, index) => {
      const key = document.createElement("li");
      key.dataset.best = String(method.best);
      key.dataset.series = String(index);
      key.style.setProperty("--series-color", seriesColor(index));
      key.textContent = method.label;
      return key;
    }));
    buildTable(document.getElementById("evaluation-weekly"), ["Week starting", ...methods.map(({ label }) => label)],
      weeks.map((row) => [row.date, ...methods.map(({ method }) => number(row[method]))]));
    requestAnimationFrame(draw);
  };
}

function forecastDeadstockCandidates(items) {
  return items.filter(item => (item.status === "red" || item.status === "yellow") &&
    item.expiry_status !== "expired" && (item.confirmed_no_expiry ||
    (item.days_to_expiry != null && item.forecast_until_expiry != null && item.unsold_at_expiry != null)))
    .sort((a, b) => Number(b.status === "red") - Number(a.status === "red") ||
      (a.days_to_expiry ?? Number.MAX_SAFE_INTEGER) - (b.days_to_expiry ?? Number.MAX_SAFE_INTEGER) || b.unsold_at_expiry - a.unsold_at_expiry);
}

async function loadProductSalesReview(getForecasts) {
  const panel = document.getElementById("product-sales-review");
  if (!panel || currentUser.role !== "owner") return;
  const days = document.getElementById("product-sales-days");
  const category = document.getElementById("product-sales-category");
  const rank = document.getElementById("product-sales-rank");
  const status = document.getElementById("product-sales-status");
  const best = document.getElementById("best-seller-review");
  const categories = document.getElementById("category-sales-review");
  const products = document.getElementById("product-sales-table");
  const peso = new Intl.NumberFormat("en-PH", {style: "currency", currency: "PHP"});
  const money = value => value == null ? "Missing records" : peso.format(value);
  let report;
  let request = 0;
  let decisions = new Map();
  let evidenceFailed = false;
  panel.hidden = false;

  function render() {
    if (!report) return;
    const selected = category.value;
    const items = report.products.filter(row => !selected || row.category === selected);
    const leaders = items.filter(row => row.units > 0 && row[rank.value] != null)
      .sort((a, b) => Number(b[rank.value]) - Number(a[rank.value]) || a.name.localeCompare(b.name))
      .slice(0, 10);
    buildTable(best, ["Product", "Category", "Units sold", "Recorded sales", "Trend", "Stock"],
      leaders.map(row => [
        row.name, row.category, row.units, money(row.revenue),
        row.units > row.prior_units ? "Up" : row.units < row.prior_units ? "Down" : "Steady",
        row.stock,
      ]), {paginate: false});
    buildTable(categories, ["Category", "Units sold", "Recorded sales", "Cost", "Gross profit"],
      report.categories.filter(row => !selected || row.category === selected).map(row => [
        row.category, row.units, money(row.revenue), money(row.cost), money(row.gross_profit),
      ]));
    buildTable(products, ["Product", "Category", "Units sold", "Recorded sales", "Cost", "Gross profit", "Action"],
      items.map(row => [row.name, row.category, row.units, money(row.revenue), money(row.cost), money(row.gross_profit), ""]));
    Array.from(products.querySelectorAll("tbody tr")).slice(0, items.length).forEach((tr, index) => {
      const item = items[index];
      const decision = decisions.get(Number(item.product_id));
      const link = document.createElement("a");
      link.textContent = decision ? productDecisionNames[decision.action] :
        evidenceFailed ? "Review evidence" : "Checking evidence…";
      link.href = productDecisionUrl(decision?.action, item.product_id);
      const cell = tr.lastElementChild;
      cell.replaceChildren(link);
      if (decision) {
        const reason = document.createElement("p");
        reason.className = "muted-text";
        reason.textContent = decision.reason;
        cell.append(reason);
      }
    });
  }

  async function refresh() {
    const generation = ++request;
    status.textContent = "Loading sales…";
    report = null;
    for (const table of [best, categories, products]) table.replaceChildren();
    try {
      const result = await api("/api/sales/product-review?days=" + encodeURIComponent(days.value));
      if (generation !== request) return;
      const selected = category.value;
      report = result;
      category.replaceChildren(new Option("All categories", ""),
        ...report.categories.map(row => new Option(row.category, row.category)));
      if (report.categories.some(row => row.category === selected)) category.value = selected;
      status.textContent = "Trend compares sales with the previous period of the same length.";
      render();
    } catch (error) {
      if (generation === request) showMessage(status, error.message, "error");
    }
  }

  days.addEventListener("change", refresh);
  category.addEventListener("change", render);
  rank.addEventListener("change", render);
  const evidence = getForecasts().then(data => {
    decisions = new Map(data.items.map(item => [Number(item.product_id), item.product_decision]));
  }).catch(() => { evidenceFailed = true; }).finally(render);
  await Promise.all([refresh(), evidence]);
}

function initStockUpload() {
  if (currentUser.role !== "owner") return;
  const byId = id => document.getElementById(id);
  const panel = byId("stock-upload");
  if (!panel) return;
  const form = byId("stock-upload-form");
  const fileInput = byId("stock-upload-file");
  const status = byId("stock-upload-status");
  const preview = byId("stock-upload-preview");
  const errors = byId("stock-upload-errors");
  const confirm = byId("stock-upload-confirm");
  let checkedFile = null;
  let checksum = null;
  panel.hidden = false;

  function resetPreview() {
    checkedFile = null;
    checksum = null;
    confirm.hidden = true;
    preview.replaceChildren();
    errors.replaceChildren();
    status.textContent = "";
  }

  async function submit(save) {
    if (!form.reportValidity()) return;
    const file = fileInput.files[0];
    if (!file || (save && (checkedFile !== file || !checksum))) return;
    const body = new FormData();
    body.append("file", file);
    if (save) body.append("confirmed_checksum", checksum);
    resetPreview();
    const controls = Array.from(form.elements);
    controls.forEach(control => { control.disabled = true; });
    status.textContent = save ? "Adding batches…" : "Checking stock file…";
    try {
      const result = await api("/api/imports/stock", {method: "POST", body});
      if (save) {
        form.reset();
        status.textContent = result.imported_rows + " batches added, " + result.units + " units received.";
        return;
      }
      buildTable(preview, ["Row", "Product", "Barcode", "Units to add", "Expiry"], result.rows.map(row => [
        row.line, row.name, row.barcode, row.quantity, row.no_expiry ? "No expiry" : row.expiry_date,
      ]), {paginate: false});
      errors.replaceChildren(...result.errors.slice(0, 25).map(row => {
        const entry = document.createElement("li");
        entry.textContent = "Row " + row.line + " · " + row.error;
        return entry;
      }));
      status.textContent = result.errors.length ? result.errors.length + " rows to fix before adding stock." :
        result.valid_rows + " batches are ready to add, for " + result.units + " more units on hand.";
      if (!result.errors.length && result.valid_rows) {
        checksum = result.checksum;
        checkedFile = file;
        confirm.hidden = false;
      }
    } catch (error) {
      showMessage(status, error.message, "error");
    } finally {
      controls.forEach(control => { control.disabled = false; });
    }
  }

  fileInput.addEventListener("change", resetPreview);
  form.addEventListener("submit", event => {
    event.preventDefault();
    void submit(false);
  });
  confirm.addEventListener("click", () => void submit(true));
  if (location.hash === "#stock-upload") panel.scrollIntoView();
}

async function loadReports() {
  initStockUpload();
  const byId = (name) => document.getElementById(name);
  const count = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  const number = (value) => value == null ? "—" : count.format(value);
  const dates = (start, end) => start ? start + (end && end !== start ? " to " + end : "") : "—";
  const evaluationProduct = byId("evaluation-product");
  const evaluate = byId("evaluation-run");
  const owner = currentUser.role === "owner";
  const renderTrend = createForecastTrend(byId("evaluation-trend-panel"), number);
  let evaluationSelection = 0;
  let previewed = null;

  function facts(target, entries) {
    byId(target).replaceChildren(...entries.map(([label, value]) => {
      const node = document.createElement("div");
      const name = document.createElement("span");
      const amount = document.createElement("strong");
      name.textContent = label;
      amount.textContent = value;
      node.append(name, amount);
      return node;
    }));
  }

  function changeEvaluationSelection() {
    evaluationSelection += 1;
    evaluate.disabled = !owner || !evaluationProduct.value;
    byId("evaluation-results").hidden = true;
    showMessage(byId("evaluation-message"), owner
      ? "Choose a product with sales history, then run the comparison."
      : "Only the store owner can run forecast evaluation.");
  }

  async function runEvaluation() {
    if (!owner || !evaluationProduct.value) return;
    const requested = evaluationSelection;
    evaluate.disabled = true;
    byId("evaluation-results").hidden = true;
    showMessage(byId("evaluation-message"), "Running earlier-to-later forecast comparisons…");
    try {
      const data = await api("/api/ai/evaluation?product_id=" + encodeURIComponent(evaluationProduct.value), {timeoutMs: 30000});
      if (requested !== evaluationSelection) return;
      showMessage(byId("evaluation-message"), data.message);
      if (data.status !== "evaluated") return;
      const paired = data.chronos_comparison;
      const pairedDetails = byId("evaluation-chronos-comparison");
      pairedDetails.textContent = paired?.weeks ?
        `${paired.weeks} matched weeks. Average error: Chronos ${paired.chronos_mae}, moving average ${paired.moving_average_mae}. ` +
        `Paired t-test p: ${paired.paired_t_p?.toFixed(4) ?? "—"}. Wilcoxon p: ${paired.wilcoxon_p?.toFixed(4) ?? "—"}. ${paired.message}` :
        paired?.message || "Comparison unavailable.";
      const winner = data.results.find((row) => row.method === data.recommended_method);
      const baseline = data.results.find((row) => row.method === "weekly_naive" && row.status === "evaluated");
      const comparison = byId("evaluation-comparison");
      comparison.hidden = !winner || !baseline || winner.method === baseline.method;
      if (!comparison.hidden) {
        comparison.replaceChildren(...[
          ["Prior-week baseline", baseline, false], ["Lowest holdout error", winner, true],
        ].map(([label, method, best]) => {
          const card = document.createElement("article");
          card.className = "mobile-evaluation-card";
          card.dataset.best = String(best);
          const title = document.createElement("h4");
          title.textContent = label;
          const score = document.createElement("strong");
          score.textContent = number(method.mae) + " units/day";
          const metadata = document.createElement("p");
          metadata.textContent = method.label + " · MAE";
          card.append(title, score, metadata);
          return card;
        }));
      }
      facts("evaluation-facts", [
        ["Product", data.product_name], ["Holdout dates", dates(data.validation_start, data.validation_end)],
        ["Sales records used", number(data.sales_rows_available)], ["Sales history", dates(data.sales_start, data.sales_end)],
        ["Weeks tested", number(data.folds.length)], ["Recorded validation units", number(data.validation_units)],
        ["Lowest validation MAE", winner ? winner.label + " · " + number(winner.mae) + " units/day" : "—"],
      ]);
      const scored = data.results.filter((row) => row.status === "evaluated")
        .sort((a, b) => a.mae - b.mae);
      const scale = Math.max(0.001, ...scored.map((row) => row.mae));
      const chart = byId("evaluation-chart");
      const heading = document.createElement("h4");
      heading.textContent = "Forecast error · lower is better";
      chart.replaceChildren(heading, ...scored.map((row) => {
        const line = document.createElement("div");
        line.className = "forecast-chart-row";
        line.dataset.winner = String(row.method === data.recommended_method);
        const label = document.createElement("span");
        label.textContent = row.label;
        const bar = document.createElement("meter");
        bar.max = scale;
        bar.value = row.mae;
        bar.setAttribute("aria-hidden", "true");
        const score = document.createElement("strong");
        score.textContent = number(row.mae);
        line.append(label, bar, score);
        return line;
      }));
      buildTable(byId("evaluation-table"), ["Method", "MAE", "RMSE", "WAPE", "Days", "Result"], data.results.map((row) => [
        row.label || row.method, number(row.mae), number(row.rmse), row.wape_pct == null ? "—" : number(row.wape_pct) + "%",
        number(row.days), row.status === "evaluated" ? "Evaluated" : row.reason,
      ]));
      buildTable(byId("evaluation-folds"), ["Trained through", "Test from", "Test through"], data.folds.map((row) => [
        row.train_through, row.test_from, row.test_through,
      ]));
      buildTable(byId("evaluation-series"), ["Date", "Recorded", ...data.results.map((row) => row.label)], data.series.map((row) => [
        row.date, number(row.actual), ...data.results.map((method) => number(row[method.method])),
      ]));
      byId("evaluation-results").hidden = false;
      const trendMethods = [baseline, winner].filter((row, index, rows) =>
        row && row.status === "evaluated" && (index === 0 || row.method !== rows[0]?.method));
      renderTrend(data, trendMethods.map((row) => ({
        method: row.method, label: row.label, best: row.method === winner?.method,
      })));
    } catch (error) {
      if (evaluationSelection === requested) {
        showMessage(byId("evaluation-message"), error.message + " Click Run model comparison to retry.", "error");
      }
    } finally {
      if (evaluationSelection === requested) evaluate.disabled = false;
    }
  }

  async function loadProviders() {
    const button = byId("ai-status-refresh");
    const status = byId("ai-provider-summary");
    button.disabled = true;
    showMessage(status, "Checking AI services…");
    try {
      const data = await api("/api/ai/status", {timeoutMs: 12000});
      const chronos = data.chronos;
      const active = chronos.status === "ready";
      byId("report-model-status").textContent = active ? "Chronos-Bolt active" : "Moving-average forecast active";
      byId("report-model-status").dataset.ready = "true";
      byId("report-model-name").textContent = active ? chronos.model : "Moving average";
      byId("report-model-detail").textContent = chronos.message;
      showMessage(status, active ? "The demand forecast model is ready." : "Forecasts are using the moving average.");
    } catch (error) {
      showMessage(status, "Could not check AI services. Use Refresh status to retry.", "error");
    } finally {
      button.disabled = false;
    }
  }

  byId("ai-status-refresh").addEventListener("click", loadProviders);

  const sourceLabels = {
    partner_pos: "Authorized POS",
    public_benchmark: "Public benchmark",
    test_data: "Test data",
    unspecified: "Unspecified",
  };

  async function loadImportHistory() {
    const result = await api("/api/imports/sales");
    buildTable(byId("import-history"), ["Source", "Label", "Sales period", "Rows added", "Units", "File checksum"],
      result.batches.map((batch) => [
        sourceLabels[batch.source_type], batch.source_label, dates(batch.period_start, batch.period_end),
        number(batch.imported_rows), number(batch.units), batch.file_sha256,
      ]));
  }

  async function sendImport(commit) {
    const form = byId("sales-import-form");
    if (!form.reportValidity()) return;
    const file = byId("sales-csv").files[0];
    const source = byId("data-source").value;
    const label = byId("data-source-label").value.trim();
    const dateFormat = byId("sales-date-format").value;
    const mapping = JSON.stringify(Object.fromEntries(
      Array.from(form.querySelectorAll("[data-import-column]"))
        .filter(input => input.value.trim())
        .map(input => [input.dataset.importColumn, input.value.trim()])
    ));
    if (!file || (commit && (!previewed || previewed.file !== file || previewed.source !== source || previewed.label !== label || previewed.dateFormat !== dateFormat || previewed.mapping !== mapping))) return;
    const formData = new FormData();
    formData.append("file", file);
    formData.append("source_type", source);
    formData.append("source_label", label);
    formData.append("preview_only", String(!commit));
    formData.append("date_format", dateFormat);
    formData.append("column_mapping", mapping);
    const inputs = [...form.querySelectorAll("input, select, button")];
    inputs.forEach((input) => { input.disabled = true; });
    showMessage(byId("import-message"), commit ? "Saving validated rows…" : "Checking sales file…");
    try {
      const result = await api("/api/imports/sales", {method: "POST", body: formData});
      facts("import-facts", [
        [commit ? "Rows added" : "Valid new rows", number(commit ? result.imported_rows : result.valid_rows)],
        ["Duplicate rows", number(result.duplicate_rows)], ["Rejected rows", number(result.skipped_rows)],
        ["Products matched", number(result.unique_products)], ["Units", number(result.units)],
        ["Sales period", dates(result.period_start, result.period_end)],
        ["Forecast data coverage", result.forecast_reliability || "—"],
      ]);
      byId("import-errors").replaceChildren(...(result.errors || []).slice(0, 10).map((entry) => {
        const row = document.createElement("li");
        row.textContent = typeof entry === "string" ? entry : "Row " + (entry.row ?? entry.line ?? "—") + " · " + (entry.error || entry.message);
        return row;
      }));
      byId("import-result").hidden = false;
      previewed = !commit && source === "partner_pos" && result.valid_rows > 0 ? {file, source, label, dateFormat, mapping} : null;
      byId("import-confirm").hidden = !previewed;
      showMessage(byId("import-message"), result.note || "Sales file checked.", "success");
      if (commit) await loadImportHistory();
    } catch (error) {
      showMessage(byId("import-message"), error.message, "error");
    } finally {
      inputs.forEach((input) => { input.disabled = false; });
    }
  }

  evaluationProduct.addEventListener("change", changeEvaluationSelection);
  evaluate.addEventListener("click", runEvaluation);
  if (owner) {
    byId("import-locked").hidden = true;
    byId("import-owner").hidden = false;
    byId("import-template").hidden = false;
    byId("sales-import-form").addEventListener("submit", (event) => { event.preventDefault(); void sendImport(false); });
    byId("sales-import-form").addEventListener("input", () => {
      previewed = null;
      byId("import-confirm").hidden = true;
      byId("import-result").hidden = true;
      showMessage(byId("import-message"), "");
    });
    byId("import-confirm").addEventListener("click", () => void sendImport(true));
    loadImportHistory().catch((error) => showMessage(byId("import-message"), error.message, "error"));
  }

  let forecastRequest;
  function getForecasts() {
    if (!forecastRequest) {
      forecastRequest = api("/api/ai/items", {timeoutMs: 20000}).catch(error => {
        forecastRequest = null;
        throw error;
      });
    }
    return forecastRequest;
  }
  const riskStatus = byId("deadstock-risk-status");
  const riskRetry = byId("deadstock-risk-retry");
  async function loadDeadstockRisk() {
    riskRetry.hidden = true;
    showMessage(riskStatus, "Checking store forecasts…");
    try {
      const data = await getForecasts();
      const matches = forecastDeadstockCandidates(data.items);
      const rows = matches.map(item => {
        const row = document.createElement("li");
        const name = document.createElement("strong");
        const evidence = document.createElement("p");
        const method = item.forecast_method === "chronos-bolt" ? "Chronos-Bolt" : "Moving average";
        name.textContent = `${item.status === "red" ? "Possible deadstock" : "At risk"} · ${item.product_name}`;
        evidence.textContent = item.confirmed_no_expiry ? item.suggested_action : `About ${number(Math.ceil(item.unsold_at_expiry))} may remain when the next batch expires on ${item.nearest_expiry}. ${item.suggested_action} (${method})`;
        row.append(name, evidence);
        return row;
      });
      byId("deadstock-risk-list").replaceChildren(...rows.slice(0, 5));
      byId("deadstock-risk-rest").replaceChildren(...rows.slice(5));
      byId("deadstock-risk-more").hidden = rows.length <= 5;
      showMessage(riskStatus, matches.length
        ? `${matches.length} ${matches.length === 1 ? "product" : "products"} to review. Check availability before discounting or reordering.`
        : "No products with enough sales history meet the risk rule today.");
    } catch (error) {
      showMessage(riskStatus, "Could not load the risk list. Try again.", "error");
      riskRetry.hidden = false;
    }
  }
  if (riskRetry) {
    riskRetry.addEventListener("click", loadDeadstockRisk);
    void loadDeadstockRisk();
  }

  const productList = api("/api/products").then((items) => {
    evaluationProduct.options[0].text = items.length ? "Select a product" : "No products available";
    for (const item of items) {
      const label = item.product_name + " · " + item.product_barcode;
      evaluationProduct.append(new Option(label, item.product_id));
    }
    evaluationProduct.disabled = !owner || !items.length;
    const initial = new URLSearchParams(location.search).get("product_id");
    if (initial && items.some((item) => String(item.product_id) === initial)) evaluationProduct.value = initial;
    changeEvaluationSelection();
    if (owner && !items.length) showMessage(byId("evaluation-message"), "Add a product with sales history to run an evaluation.");
  }).catch((error) => {
    evaluationProduct.options[0].text = "Products unavailable";
    showMessage(byId("evaluation-message"), "Could not load products. Refresh the page to retry.", "error");
    throw error;
  });
  await Promise.all([productList, loadProviders(), loadSalesPerformance(), loadProductSalesReview(getForecasts)]);
}

// Keep one report open at a time without recreating live forms or tables.
function compactReports() {
  const sales = document.getElementById("product-sales-review");
  if (!sales || sales.querySelector(".report-fold")) return;
  function fold(parent, title, nodes, group) {
    const box = document.createElement("details");
    box.className = "report-fold";
    box.setAttribute("name", group);
    const summary = document.createElement("summary");
    summary.textContent = title;
    parent.insertBefore(box, nodes[0]);
    box.append(summary, ...nodes);
  }
  for (const heading of [...sales.children].filter(node => node.tagName === "H3")) {
    const nodes = [];
    let next = heading.nextElementSibling;
    while (next && next.tagName !== "H3") {
      nodes.push(next);
      next = next.nextElementSibling;
    }
    if (nodes.length) {
      fold(sales, heading.textContent, nodes, "sales-view");
      heading.remove();
    }
  }
  for (const panel of [document.querySelector('[aria-labelledby="deadstock-risk-heading"]'),
    document.getElementById("stock-upload"), sales, document.getElementById("store-goals"),
    document.getElementById("stock-loss-panel")]) {
    const title = panel?.querySelector("h2,h3");
    if (!title) continue;
    title.hidden = true;
    fold(panel, title.textContent, [...panel.children], "report-view");
  }
  function reveal() {
    const target = document.getElementById(location.hash.slice(1));
    const box = target?.querySelector(":scope > details.report-fold");
    if (box) box.open = true;
  }
  window.addEventListener("hashchange", reveal);
  reveal();
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", compactReports);
else compactReports();
