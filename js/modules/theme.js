const root = document.documentElement;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let switching = false;

// Called after the shell has inserted its buttons, including the dashboard toggle.
export function initTheme() {
  const theme = root.dataset.theme;
  for (const button of document.querySelectorAll("[data-theme-toggle]")) {
    button.setAttribute("aria-pressed", String(theme === "dark"));
    button.title = theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
  }
  document.dispatchEvent(new CustomEvent("themechange", { detail: { theme } }));
}

function applyTheme(theme) {
  root.dataset.theme = theme;
  try {
    localStorage.setItem("notepilot-theme", theme);
  } catch {
    // Switching still works for the current page without storage.
  }
  initTheme();
  // Resolve the new palette with element transitions disabled, even on the instant path.
  document.querySelector('meta[name="theme-color"]').content =
    getComputedStyle(root).getPropertyValue("--bg").trim();
}

export async function toggleTheme(event, button) {
  if (switching) return;
  switching = true;
  const next = root.dataset.theme === "dark" ? "light" : "dark";
  const rect = button.getBoundingClientRect();
  const keyboard = event.detail === 0 && !event.pointerType;
  const x = keyboard ? rect.left + rect.width / 2 : event.clientX;
  const y = keyboard ? rect.top + rect.height / 2 : event.clientY;
  root.style.setProperty("--x", x + "px");
  root.style.setProperty("--y", y + "px");
  root.classList.add("theme-switching");

  try {
    if (!document.startViewTransition || reducedMotion.matches ||
        !CSS.supports("mask-image", "linear-gradient(black, black)")) {
      applyTheme(next);
      return;
    }

    const transition = document.startViewTransition(() => applyTheme(next));
    // A skipped animation can reject ready even when the DOM update succeeds.
    transition.ready.catch(() => {});
    await transition.finished;
  } catch {
    if (root.dataset.theme !== next) applyTheme(next);
  } finally {
    root.classList.remove("theme-switching");
    switching = false;
  }
}
