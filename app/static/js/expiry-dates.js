/* Calendar-day expiry math for Manila and the shared status labels. */
"use strict";
const expiryDates = (() => {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const thresholds = { urgent: 3, week: 7, month: 30 };
  const millisPerDay = 86400000;
  function manilaDay(now = Date.now()) {
    return new Date(now + 8 * 3600000).toISOString().slice(0, 10);
  }
  function describe(value, today = manilaDay(), now = Date.now()) {
    if (!value) return { days: null, band: "neutral", text: "No expiry date" };
    const date = String(value).slice(0, 10);
    const [year, month, day] = date.split("-").map(Number);
    const days = Math.round((Date.parse(date) - Date.parse(today)) / millisPerDay);
    const band = days < 0 ? "expired" : days <= thresholds.urgent ? "urgent" :
      days <= thresholds.week ? "week" : days <= thresholds.month ? "month" : "neutral";
    const icon = { expired: "⛔", urgent: "⚠", week: "◷", month: "◈", neutral: "📅" }[band];
    const hours = today === manilaDay(now) ? Math.ceil(untilMidnight(now) / 3600000) : null;
    const todayLabel = hours === null ? "Expires today" : hours <= 1 ? "Expires today · under 1 hour left" :
      `Expires today · about ${hours} hours left`;
    const label = days < 0 ? `Expired ${-days} day${days === -1 ? "" : "s"} ago` : days === 0 ? todayLabel :
      days === 1 ? "Expires tomorrow" : `${days} days left`;
    return { days, band, text: `${icon} ${months[month - 1]} ${day}, ${year} · ${label}` };
  }
  function untilMidnight(now = Date.now()) {
    return millisPerDay - ((now + 8 * 3600000) % millisPerDay);
  }
  return { describe, manilaDay, untilMidnight, thresholds };
})();
if (typeof module !== "undefined") module.exports = expiryDates;
