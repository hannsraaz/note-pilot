export function initInstall() {
  const downloads = document.getElementById("downloads");
  if (downloads && (navigator.userAgentData?.platform === "Android" || /Android/i.test(navigator.userAgent))) {
    downloads.classList.add("on-android");
  }
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register("./sw.js").catch(error => {
    console.warn("NotePilot offline screen unavailable", error);
  });
}
