"use strict";

document.addEventListener("DOMContentLoaded", () => {
  const openers = document.querySelectorAll("[data-review-open]");
  for (const button of openers) {
    const dialog = document.getElementById(button.dataset.reviewOpen);
    button.setAttribute("aria-haspopup", "dialog");
    button.addEventListener("click", () => dialog.showModal());
    dialog.querySelector("[data-review-close]").addEventListener("click", () => dialog.close());
  }

  const filter = new URLSearchParams(window.location.search).get("alert");
  const alerts = document.getElementById("inventory-feed-dialog");
  if (alerts && ["stockout", "expiry", "reorder"].includes(filter)) alerts.showModal();
});
