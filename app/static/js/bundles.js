function initBundles() {
  if (currentUser.role !== "owner") return;
  const byId = id => document.getElementById(id);
  const report = byId("bundle-report");
  if (report) {
    report.hidden = false;
    const status = byId("bundle-report-status");
    api("/api/bundles/summary").then(data => {
      status.textContent = data.bundles_sold + " bundles sold · " + data.bundles_sold +
        " units of items you wanted to clear · " + stockLossCurrency.format(data.recovery_sales) +
        " in sales for those items before checkout discounts.";
    }).catch(error => showMessage(status, error.message, "error"));
  }
  const panel = byId("bundle-panel");
  if (!panel) return;
  panel.hidden = false;
  const active = byId("bundle-active-review");
  async function refreshReview() {
    try {
      const rows = await api("/api/bundles/review");
      active.replaceChildren();
      if (rows.length) buildTable(active, ["Item", "Bundle code", "Status", "Next step"], rows.map(row => [
        row.product_name, row.barcode, row.units_sold >= row.unit_limit ? "Bundle limit reached" :
          "In a bundle · " + row.units_sold + " sold",
        Number(row.review_price) ? "No sales after 7 days. Try another partner or review the discount." : "",
      ]));
    } catch (error) {
      showMessage(active, error.message, "error");
    }
  }
  void refreshReview();
  const dialog = byId("bundle-dialog");
  const target = byId("bundle-target");
  const partner = byId("bundle-partner");
  const status = byId("bundle-status");
  const reason = byId("bundle-reason");
  const priceLabel = byId("bundle-price");
  const discount = byId("bundle-discount");
  const end = byId("bundle-end");
  const create = byId("bundle-create");
  let options = [];
  let number = 0;
  let saving = false;

  function updatePreview() {
    const chosen = options.find(row => String(row.product_id) === partner.value);
    create.disabled = saving || !chosen || !discount.validity.valid || chosen.cost == null;
    priceLabel.textContent = "";
    reason.textContent = "";
    const tag = byId("bundle-tag");
    tag.hidden = true;
    const details = byId("bundle-details");
    details.hidden = !chosen?.combined;
    if (!chosen) return;
    if (chosen.combined) details.querySelector("p").textContent =
      "Support " + (chosen.support * 100).toFixed(1) + "% · Confidence " +
      (chosen.confidence * 100).toFixed(1) + "% · Lift " + chosen.lift.toFixed(2);
    reason.textContent = chosen.combined
      ? "Customers bought these together " + chosen.combined + " times in the last 180 days."
      : "Same category. There are too few purchases together to confirm the match.";
    if (chosen.cost == null) {
      priceLabel.textContent = "Set the purchase cost of both products in Products first.";
      return;
    }
    if (!discount.validity.valid) return;
    const regular = Number(chosen.regular_price);
    const cost = Number(chosen.cost);
    const quote = Math.max(Math.ceil(Math.round(cost * 100) / 100),
      Math.round(Math.round(regular * 100) * (100 - discount.valueAsNumber) / 10000));
    if (quote >= regular) {
      create.disabled = true;
      priceLabel.textContent = "This pair has no room for a discount above purchase cost.";
      return;
    }
    tag.hidden = false;
    tag.textContent = "Shelf tag · " + target.selectedOptions[0].textContent + " + " + chosen.name +
      " · Both for " + stockLossCurrency.format(quote);
    priceLabel.textContent = "Regular " + stockLossCurrency.format(regular) + " · Bundle " +
      stockLossCurrency.format(quote) + " · Customer saves " + stockLossCurrency.format(regular - quote) +
      " · Gross profit " + stockLossCurrency.format(quote - cost);
  }

  async function loadPartners() {
    const request = ++number;
    options = [];
    partner.replaceChildren(new Option("Choose a partner", ""));
    updatePreview();
    if (!target.value) return;
    showMessage(status, "Finding partners…");
    try {
      const result = await api("/api/bundles/partners/" + encodeURIComponent(target.value));
      if (request !== number) return;
      options = result.partners;
      partner.append(...options.map(row => {
        const label = !row.combined ? "Based on category" : row.lift >= 2 ? "Strong" : row.lift >= 1.5 ? "Good" : "Fair";
        return new Option(row.name + " · " + label + (row.combined ? " · Bought together " + row.combined + " times" : ""), row.product_id);
      }));
      if (options.length) partner.selectedIndex = 1;
      showMessage(status, options.length ? "" : "No partner with recorded sales and available stock.");
      updatePreview();
    } catch (error) {
      if (request === number) showMessage(status, error.message, "error");
    }
  }

  byId("bundle-open").addEventListener("click", async () => {
    target.replaceChildren(new Option("Choose an item", ""));
    options = [];
    updatePreview();
    dialog.showModal();
    showMessage(status, "Checking at-risk and slow-selling stock…");
    const nextWeek = new Date(Date.now() + 7 * 86400000);
    const dateParts = new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit"})
      .formatToParts(nextWeek);
    end.value = ["year", "month", "day"].map(type => dateParts.find(part => part.type === type).value).join("-");
    try {
      const [data, defaults] = await Promise.all([
        api("/api/ai/items", {timeoutMs: 20000}), api("/api/bundles/defaults")
      ]);
      discount.value = defaults.discount;
      const eligible = data.items.filter(row => row.sellable_stock > 0 && row.expiry_status !== "expired" &&
        (["red", "yellow"].includes(row.status) || (row.history_days >= 28 && row.sold_last_28_days <= 3)));
      target.append(...eligible.map(row => new Option(row.product_name, row.product_id)));
      showMessage(status, eligible.length ? "Choose an item to get suggestions." : "No eligible stock needs a bundle.");
      const requested = new URLSearchParams(location.search).get("product_id");
      if (eligible.some(item => String(item.product_id) === requested)) {
        target.value = requested;
        await loadPartners();
      }
    } catch (error) {
      showMessage(status, error.message, "error");
    }
  });
  if (location.hash === "#bundle-panel" && new URLSearchParams(location.search).has("product_id")) {
    byId("bundle-open").click();
  }
  target.addEventListener("change", loadPartners);
  partner.addEventListener("change", updatePreview);
  dialog.querySelectorAll("[data-discount]").forEach(button => button.addEventListener("click", () => {
    discount.value = button.dataset.discount;
    updatePreview();
  }));
  discount.addEventListener("input", updatePreview);
  byId("bundle-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (saving || create.disabled) return;
    saving = true;
    updatePreview();
    try {
      const data = await api("/api/bundles", {method: "POST", body: {
        product_id: Number(target.value), partner_id: Number(partner.value),
        discount: discount.valueAsNumber, end_date: end.value, unit_limit: byId("bundle-limit").valueAsNumber,
      }});
      showMessage(status, "Bundle created. Enter " + data.barcode + " in Checkout to sell it.", "success");
      partner.selectedIndex = 0;
      void refreshReview();
    } catch (error) {
      showMessage(status, error.message, "error");
    } finally {
      saving = false;
      updatePreview();
    }
  });
}
