// Run synchronously in the head, before the first stylesheet and module scripts.
(() => {
  // Clear by default. ?glass=auto follows the system for this tab.
  let glass = new URLSearchParams(location.search).get("glass");
  try {
    if (glass === "auto") sessionStorage.setItem("notepilot-glass", glass);
    else if (glass === "clear") sessionStorage.removeItem("notepilot-glass");
    else glass = sessionStorage.getItem("notepilot-glass");
  } catch { /* The URL still works without session storage. */ }
  document.documentElement.dataset.glass = glass === "auto" ? "auto" : "clear";

  let theme;
  try {
    theme = localStorage.getItem("notepilot-theme");
  } catch {
    // Storage may be blocked in a private or embedded browsing context.
  }
  if (theme !== "light" && theme !== "dark") {
    theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#000000" : "#FFFFFF";
})();
