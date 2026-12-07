/* ===================== HELPERS ===================== */
const $ = (id) => document.getElementById(id);
const fmt = (v, dp = 1) =>
  v === null || v === undefined
    ? "–"
    : Number(v).toLocaleString("en-IN", {
        maximumFractionDigits: dp,
        minimumFractionDigits: 0,
      });
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c],
  );
const SOURCES = {
  Borewell: { label: "Borewell" },
  Lake: { label: "Lake" },
  Municipal_Tap: { label: "Municipal Tap" },
  Reservoir: { label: "Reservoir" },
  River: { label: "River (Krishna/Godavari)" },
};
const srcLabel = (key) =>
  (SOURCES[key] || { label: String(key || "").replace(/_/g, " ") }).label;
const monthLabel = (ym) => {
  const [y, m] = ym.split("-");
  return (
    [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ][+m - 1] +
    " " +
    y
  );
};

function limitCheck(value, limit) {
  if (!limit || value === null) return null;
  const [lo, hi] = limit;
  if (lo !== null && value < lo)
    return { state: "low", text: `below ${lo}` };
  if (hi !== null && value > hi)
    return { state: "high", text: `above ${hi}` };
  return { state: "ok", text: "within limit" };
}
const limitText = (l) =>
  !l
    ? "–"
    : l[0] !== null && l[1] !== null
      ? `${l[0]} – ${l[1]}`
      : l[1] !== null
        ? `≤ ${l[1]}`
        : `≥ ${l[0]}`;
