(() => {
  const form = document.getElementById("product-csv-form");
  const file = document.getElementById("product-csv-file");
  const consent = document.getElementById("product-csv-confirm");
  const status = document.getElementById("product-csv-status");
  const preview = document.getElementById("product-csv-preview");
  let ready = false;
  let pending = false;
  file.addEventListener("change", () => {
    ready = false;
    consent.disabled = true;
    preview.replaceChildren();
    status.textContent = "";
  });

  async function send(confirm) {
    if (pending || (confirm && !ready) || !file.files[0]) return;
    pending = true;
    ready = false;
    consent.disabled = true;
    file.disabled = true;
    const body = new FormData();
    body.append("file", file.files[0]);
    body.append("confirm", String(confirm));
    try {
      const result = await api("/api/imports/products", {method:"POST", body});
      if (result.errors.length) {
        status.textContent = "Correct the listed issues before importing.";
        buildTable(preview, ["Row", "Reason"], result.errors.map(error => [error.row,error.reason]));
      } else if (confirm) {
        status.textContent = result.imported + " products imported.";
        preview.replaceChildren();
        await loadProducts();
        refreshStockAlerts();
      } else {
        status.textContent = result.row_count + " valid rows. Preview shows the first 20.";
        buildTable(preview, ["SKU","Product","Quantity","Price"], result.preview.map(row =>
          [row.product_barcode,row.product_name,row.product_quantity,row.price]));
        ready = result.row_count > 0;
      }
    } catch(error) { status.textContent = error.message; }
    finally { pending = false; file.disabled = false; consent.disabled = !ready; }
  }
  form.addEventListener("submit", event => {event.preventDefault(); send(false);});
  consent.addEventListener("click", () => send(true));
  document.addEventListener("smart-stock:ready", () => {
    document.getElementById("product-csv").hidden = currentUser?.role !== "owner";
  }, {once:true});
})();
