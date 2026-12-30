import { getApiBaseUrl, getStoredToken, invalidateReads, refreshSession } from "./api.js";
import { subscribe } from "./sync.js";
import { formatNumber } from "./utils.js";

// Watch only mounted note IDs. A long list prioritizes cards in the viewport.
function mounted() {
  const cards = [...document.querySelectorAll("[data-live-id]")];
  const ids = new Set();
  if (cards.length > 50) {
    for (const card of cards) {
      const box = card.getBoundingClientRect();
      if (box.bottom > 0 && box.top < innerHeight) ids.add(card.dataset.liveId);
    }
  }
  for (const card of cards) ids.add(card.dataset.liveId);
  return [...ids].slice(0,50);
}

function watchCards(send) {
  let last = "", timer;
  const flush = () => {
    const ids = mounted();
    const key = JSON.stringify(ids);
    if (key !== last) send(ids);
    last = key;
  };
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(flush,150);
  }
  const observer = new MutationObserver(records => {
    if (records.some(record => [...record.addedNodes,...record.removedNodes].some(node =>
        node.matches?.("[data-live-id]") || node.querySelector?.("[data-live-id]")))) schedule();
  });
  observer.observe(document.body,{childList:true,subtree:true});
  window.addEventListener("scroll",schedule,{passive:true});
  schedule();
  return () => {
    clearTimeout(timer);
    observer.disconnect();
    window.removeEventListener("scroll",schedule);
  };
}

let close;
const versions = new Map();
export function watchLibrary() {
  close?.();
  versions.clear();
  const page = location.pathname.split("/").pop();
  if (!["","index.html","semesters.html","library.html","dashboard.html","note.html"].includes(page) ||
      !window.WebSocket) return;
  const note = page === "note.html" ? new URLSearchParams(location.search).get("id") : null;
  const base = new URL(getApiBaseUrl(), location.href);
  if (base.protocol !== "https:" && !["localhost","127.0.0.1"].includes(base.hostname)) return;
  close = subscribe({
    url:getApiBaseUrl().replace(/^http/, "ws") + "/api/live",
    hello:() => ({token:getStoredToken(), note, ids:mounted()}),
    watch:page === "semesters.html" ? undefined : watchCards,
    refresh:refreshSession,
    receive(change) {
      invalidateReads();
      if (change.type === "resume") versions.clear();
      if (change.id) {
        const cards = document.querySelectorAll('[data-live-id="' + CSS.escape(change.id) + '"]');
        if (change.type === "delete") cards.forEach(card => card.remove());
        for (const [key, label] of [["likeCount","likes"],["downloadCount","downloads"]]) {
          if (!(key in change)) continue;
          const id = change.id + "/" + key;
          const version = change.version.replace(/Z$/, "");
          if (version < versions.get(id)?.version) continue;
          if (versions.size >= 512) versions.delete(versions.keys().next().value);
          versions.set(id, {version, value:change[key]});
          for (const card of cards) {
            const field = card.querySelector("[data-" + label + "]");
            if (field) field.textContent = formatNumber(change[key]) + " " + label;
          }
        }
      }
      document.dispatchEvent(new CustomEvent("notechange",{detail:change}));
    }
  });
}

export function currentCounts(note) {
  const version = (note._updateTime || "").replace(/Z$/, "");
  for (const key of ["likeCount","downloadCount"]) {
    const update = versions.get(note.id + "/" + key);
    if (update && update.version > version) note[key] = update.value;
  }
  return note;
}
