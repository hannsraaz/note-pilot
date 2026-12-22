import { getConfigWarnings } from "./config.js";
import { getCurrentUser, logoutUser, observeAuthState } from "./auth.js";
import { setLoading, showToast } from "./ui.js";
import { initNavigation, updateAuthShell } from "./navigation.js";

let warningsShown = false;

function showConfigWarningsOnce() {
  if (warningsShown) {
    return;
  }

  getConfigWarnings().forEach((warning) => {
    showToast(warning, "error");
  });

  warningsShown = true;
}

function getCurrentPageUrl() {
  const fileName = window.location.pathname.split("/").pop() || "index.html";
  return `${fileName}${window.location.search}`;
}

export function initShellPage({ requireAuth = false, onAuthResolved } = {}) {
  initNavigation(getCurrentUser(), async () => {
    try {
      await logoutUser();
      window.location.href = "./login.html";
    } catch (error) {
      showToast(error.message, "error");
    }
  });
  showConfigWarningsOnce();

  return observeAuthState(async (user) => {
    updateAuthShell(user);

    if (requireAuth && !user) {
      const redirect = encodeURIComponent(getCurrentPageUrl());
      window.location.href = `./login.html?redirect=${redirect}`;
      return;
    }

    if (requireAuth) document.querySelector("main").hidden = false;
    await onAuthResolved?.(user);
  });
}

export { setLoading, showToast };
