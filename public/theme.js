/* Runs before the first paint so a saved light or dark choice never flashes. Storage key: zudio:theme. */
(function () {
  try {
    var saved = localStorage.getItem("zudio:theme");
    var dark = saved ? saved === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  } catch (e) {
    document.documentElement.dataset.theme = "light";
  }
})();
