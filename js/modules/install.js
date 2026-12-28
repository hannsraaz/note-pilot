// The browser owns the prompt and decides when installation is available.
export function initInstall(button) {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register("./sw.js").catch(error => {
    console.warn("NotePilot offline screen unavailable", error);
  });

  if (matchMedia("(display-mode: standalone)").matches) return;
  let prompt;
  window.addEventListener("beforeinstallprompt", event => {
    if (matchMedia("(max-width: 980px)").matches) event.preventDefault();
    prompt = event;
    button.classList.remove("hidden");
  });
  window.addEventListener("appinstalled", () => {
    button.classList.add("hidden");
    prompt = null;
  });
  button.addEventListener("click", async () => {
    if (!prompt) return;
    const current = prompt;
    prompt = null;
    button.classList.add("hidden");
    button.closest("dialog")?.close();
    await current.prompt();
  });
}
