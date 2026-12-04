(() => {
  const form = document.getElementById("account-editor");
  const status = document.getElementById("account-admin-status");
  const secret = document.getElementById("account-temporary-password");
  const cancel = document.getElementById("account-edit-cancel");
  const active = document.getElementById("account-active-option");
  const panel = document.getElementById("account-edit-panel");
  let editing = null;

  function reset() {
    editing = null;
    form.reset();
    active.hidden = true;
    cancel.hidden = true;
    panel.hidden = true;
  }

  function beginEdit(user) {
    editing = user.users_id;
    panel.hidden = false;
    form.elements.first_name.value = user.users_fname || "";
    form.elements.last_name.value = user.users_lname || "";
    form.elements.email.value = user.cre_username;
    form.elements.role.value = user.users_role === "owner" ? "owner" : "clerk";
    form.elements.active.checked = Boolean(user.cre_status);
    active.hidden = false;
    cancel.hidden = false;
    form.elements.first_name.focus();
  }

  async function mutate(url, options) {
    secret.textContent = "";
    status.textContent = "";
    try {
      const result = await api(url, options);
      if (result.temporary_password) {
        secret.textContent = "Temporary password (copy now): " + result.temporary_password;
      }
      status.textContent = "Account changes saved.";
      reset();
      await refresh();
    } catch (error) {
      status.textContent = error.message;
    }
  }

  async function refresh() {
    if (!currentUser || currentUser.role !== "owner") return;
    try {
      const users = await api("/api/users");
      const table = document.getElementById("users-table");
      buildTable(table, ["ID", "Name", "Email", "Role", "Status", "Actions"],
        users.map(user => [user.users_id, [user.users_fname, user.users_lname].filter(Boolean).join(" "),
          user.cre_username, user.users_role, user.cre_status ? "Active" : "Inactive", ""]));
      const rows = table.querySelectorAll("tbody tr");
      users.forEach((user, index) => {
        const cell = rows[index]?.lastElementChild;
        if (!cell) return;
        const path = "/api/admin/users/" + user.users_id;
        for (const [label, execute] of [
          ["Edit", () => beginEdit(user)],
          ["Reset password", () => { if (confirm("Reset this account’s password?")) mutate(path + "/reset-password", {method:"POST"}); }],
          ["Delete", () => { if (confirm("Delete this account’s access?")) mutate(path, {method:"DELETE"}); }],
        ]) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "btn btn-secondary";
          button.textContent = label;
          button.addEventListener("click", execute);
          cell.append(button);
        }
      });
    } catch (error) { status.textContent = error.message; }
  }

  cancel.addEventListener("click", reset);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (editing === null) return;
    const button = event.submitter;
    const payload = Object.fromEntries(new FormData(form));
    payload.active = form.elements.active.checked;
    button.disabled = true;
    try {
      await mutate("/api/admin/users/" + editing, {method:"PATCH", body:payload});
    } finally { button.disabled = false; }
  });
  document.addEventListener("smart-stock:ready", refresh, {once:true});
})();
