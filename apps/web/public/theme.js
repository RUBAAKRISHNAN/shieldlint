// Runs before the first paint, so a dark-mode visitor never sees a white flash.
(function () {
  var saved = null;
  try {
    saved = localStorage.getItem("theme");
  } catch {
    // Storage can be blocked; follow the system setting then.
  }
  var dark = saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
})();
