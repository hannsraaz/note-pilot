// Run synchronously in the head, before the first stylesheet and module scripts.
(() => {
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
  document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#0f0f0f" : "#f5f5f7";
})();
