(() => {
  const chart = document.getElementById("sales-chart");
  const ring = document.getElementById("daily-sales-ring");
  const total = document.getElementById("daily-sales-total");
  const dialog = document.getElementById("dashboard-sales-dialog");
  if (!chart || !ring || !total || !dialog) return;

  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const count = new Intl.NumberFormat();
  let animation;

  function render(animate = false) {
    const days = Array.from(chart.querySelectorAll(".chart-column"), (column) => ({
      units: Number(column.querySelector("strong")?.textContent),
      color: getComputedStyle(column).getPropertyValue("--sales-bar-top").trim() || "#329ad0",
    }));
    const sum = days.reduce((acc, day) => acc + (day.units > 0 ? day.units : 0), 0);
    total.textContent = days.length ? count.format(sum) : "—";
    let start = 0;
    const stops = [];
    for (const {units, color} of days) {
      if (!(units > 0)) continue;
      const end = start + units / sum * 100;
      stops.push(color + " " + start + "% " + Math.min(end, 100) + "%");
      start = end;
    }
    ring.style.backgroundImage = stops.length ? "conic-gradient(" + stops.join(", ") + ")" : "";
    animation?.cancel();
    if (animate && sum > 0 && !motion.matches) {
      animation = ring.animate(
        [{opacity: 0.25, transform: "rotate(-32deg) scale(.88)"}, {opacity: 1, transform: "rotate(0deg) scale(1)"}],
        {duration: 560, easing: "cubic-bezier(.2,.75,.25,1)"}
      );
    }
  }

  new MutationObserver(() => render(dialog.open)).observe(chart, {childList: true});
  new MutationObserver(() => render(dialog.open)).observe(dialog, {attributes: true, attributeFilter: ["open"]});
  motion.addEventListener("change", () => animation?.cancel());
  render();
})();
