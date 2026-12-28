export function initInstall(dialog) {
  const android = navigator.userAgentData?.platform === "Android" || /Android/i.test(navigator.userAgent);

  for (const trigger of document.querySelectorAll("[data-download]")) {
    trigger.addEventListener("click", () => {
      trigger.closest("dialog")?.close();
      dialog.showModal();
    });
  }
  dialog.querySelector("[data-close-download]").onclick = () => dialog.close();

  if (android) dialog.classList.add("on-android");
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register("./sw.js").catch(error => {
    console.warn("NotePilot offline screen unavailable", error);
  });
}
