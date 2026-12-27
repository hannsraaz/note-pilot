// Run synchronously in the head, before the first stylesheet and module scripts.
(() => {
  // An explicit preview choice follows this tab without changing OS preferences.
  let glass = new URLSearchParams(location.search).get("glass");
  try {
    if (glass === "clear") sessionStorage.setItem("notepilot-glass", glass);
    else if (glass === "auto") sessionStorage.removeItem("notepilot-glass");
    else glass = sessionStorage.getItem("notepilot-glass");
  } catch { /* The URL still works without session storage. */ }
  if (glass === "clear") document.documentElement.dataset.glass = "clear";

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
  document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#111B2B" : "#F8F9FC";
})();
