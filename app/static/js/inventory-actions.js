(() => {
  const form = document.getElementById("inventory-policy");
  const status = document.getElementById("inventory-actions-status");
  async function load() {
    try {
      const {policy, actions} = await api("/api/inventory/actions");
      for (const [key, value] of Object.entries(policy)) form.elements[key].value = value;
      form.hidden = currentUser?.role !== "owner";
      const table = document.getElementById("inventory-actions-table");
      if (actions.length) buildTable(table, ["Product", "On hand", "Signals", "Suggested action"],
        actions.map(item => [item.name, item.stock, item.tags.join(", ").replaceAll("_"," "), item.recommendations.join(" ")]));
      else table.textContent = "No items match the current inventory rules.";
    } catch (error) {
      status.textContent = error.message;
    }
  }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    event.submitter.disabled = true;
    try {
      const policy = Object.fromEntries([...new FormData(form)].map(([key,value]) => [key, Number(value)]));
      await api("/api/admin/inventory-policy", {method:"PUT",body:policy});
      status.textContent = "Rules saved.";
      document.dispatchEvent(new Event("smart-stock:inventory-policy-updated"));
      await load();
    } catch (error) { status.textContent = error.message; }
    finally { event.submitter.disabled = false; }
  });
  document.addEventListener("smart-stock:ready", () => { if(currentUser) load(); }, {once:true});
})();
