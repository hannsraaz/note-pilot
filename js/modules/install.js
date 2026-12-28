export function initInstall(dialog) {
  const button = dialog.querySelector("#installApp");
  const help = dialog.querySelector("#installHelp");
  const android = navigator.userAgentData?.platform === "Android" || /Android/i.test(navigator.userAgent);
  const instructions = "In Chrome, open the menu and choose Add to Home screen, then Install.";

  for (const trigger of document.querySelectorAll("[data-download]")) {
    trigger.addEventListener("click", () => {
      trigger.closest("dialog")?.close();
      dialog.showModal();
    });
  }
  dialog.querySelector("[data-close-download]").onclick = () => dialog.close();

  if (android) {
    dialog.classList.add("on-android");
    help.textContent = instructions;
  }
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register("./sw.js").catch(error => {
    console.warn("NotePilot offline screen unavailable", error);
  });

  // Only offer a native Android prompt on the device that will install it.
  if (!android) return;
  let pending;
  function installed() {
    pending = null;
    button.classList.add("hidden");
    help.textContent = "NotePilot is installed on this device.";
  }
  if (matchMedia("(display-mode: standalone)").matches) {
    installed();
    return;
  }
  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    pending = event;
    help.textContent = "Add NotePilot to your home screen and open it like an app.";
    button.classList.remove("hidden");
  });
  window.addEventListener("appinstalled", installed);
  button.addEventListener("click", async () => {
    if (!pending) return;
    const current = pending;
    pending = null;
    button.classList.add("hidden");
    help.textContent = instructions;
    try {
      await current.prompt();
      const choice = await current.userChoice;
      if (choice.outcome === "accepted" && help.textContent === instructions) {
        help.textContent = "Installation requested. Check your home screen.";
      }
    } catch {
      // The browser can expire a prompt. Keep the manual steps visible.
    }
  });
}
