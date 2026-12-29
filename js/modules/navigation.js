import { initMotion, openFrom } from "./motion.js";
import { initInstall } from "./install.js";
import { initBranchPicker } from "../branches.js";
import { getInitials } from "./utils.js";
import { initTheme, toggleTheme } from "./theme.js";

const items = [
  ["semesters", "Semesters", "./semesters.html"],
  ["library", "Library", "./library.html"],
  ["upload", "Upload", "./upload.html"]
];

function links(className) {
  return items.map(([key, label, href]) =>
    `<a class="${className}" data-nav="${key}" href="${href}">${label}</a>`
  ).join("");
}

function syncCurrentPage() {
  const page = document.body.dataset.page;
  for (const link of document.querySelectorAll("[data-nav]")) {
    const current = link.dataset.nav === page;
    link.classList.toggle("is-active", current);
    if (current) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

export function updateAuthShell(user) {
  const avatar = document.getElementById("userAvatarLink");
  const mobile = document.getElementById("mobileAuthLink");
  const initials = document.getElementById("userAvatarInitials");
  avatar.href = mobile.href = user ? "./dashboard.html" : "./login.html";
  mobile.textContent = user ? "Dashboard" : "Sign in";
  for (const link of [avatar, mobile]) {
    if (document.body.dataset.page === (user ? "dashboard" : "login")) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  avatar.setAttribute("aria-label", mobile.textContent);
  if (["dashboard", "login"].includes(document.body.dataset.page)) {
    avatar.setAttribute("aria-current", "page");
    mobile.classList.add("is-active");
  }
  document.getElementById("userAvatarFallback").classList.toggle("hidden", !!user);
  initials.classList.toggle("hidden", !user);
  initials.textContent = user ? getInitials(user.displayName || "Student") : "";
  document.getElementById("mobileSignOut").classList.toggle("hidden", !user);
  document.getElementById("signOut").classList.toggle("hidden", !user);
}

// Track the furthest position in the current direction so small trackpad
// deltas accumulate, but jitter around the turning point cannot toggle the bar.
function initScrollNavigation(header) {
  const threshold = 12;
  const page = document.scrollingElement;
  const position = () => Math.max(0, Math.min(window.scrollY, page.scrollHeight - page.clientHeight));
  let pivot = position();
  let hidden = false;

  function setHidden(next) {
    if (next === hidden) return;
    hidden = next;
    document.body.classList.toggle("nav-hidden", hidden);
  }

  function update() {
    const y = position();
    if (y === 0 || (header.contains(document.activeElement) && document.activeElement.matches(":focus-visible"))) {
      pivot = y;
      setHidden(false);
      return;
    }

    pivot = hidden ? Math.max(pivot, y) : Math.min(pivot, y);
    if (Math.abs(y - pivot) >= threshold) {
      setHidden(!hidden);
      pivot = y;
    }
  }

  // Document scroll events already follow the browser's rendering cadence.
  // Sample each reversal; only change the DOM when visibility changes.
  window.addEventListener("scroll", update, { passive: true });

  header.addEventListener("focusin", () => {
    pivot = position();
    setHidden(false);
  });
}

export function initNavigation(user, onLogout) {
  const header = document.getElementById("siteHeader");
  header.innerHTML = `
    <div class="np-topbar-inner">
      <div class="np-topbar-left">
        <a class="np-logo" href="./index.html" aria-label="NotePilot home">
          <svg class="np-logo-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>
          <span>NotePilot</span>
        </a>
        <nav class="np-nav" aria-label="Main">
          ${links("np-nav-link")}
          <a class="np-nav-link" href="./download.html" data-nav="download">Download</a>
        </nav>
      </div>
      <div class="np-topbar-right">
        <button type="button" class="branch-switch" aria-haspopup="dialog" aria-controls="branchPicker" data-branch-switch></button>
        <a class="np-icon-btn mobile-download" href="./download.html" aria-label="Download NotePilot">
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 3v12m-5-5 5 5 5-5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>
          </svg>
        </a>
        <button class="np-search-trigger" type="button" id="searchTrigger" aria-controls="searchModal" aria-expanded="false" aria-label="Search notes" aria-haspopup="dialog">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><path d="M5 5l14 14M19 5 5 19"/></svg>
          <span>Search notes...</span>
          <kbd>${/Mac|iPhone|iPad/.test(navigator.platform) ? "&#8984;K" : "Ctrl K"}</kbd>
        </button>
        <button class="np-icon-btn" type="button" data-theme-toggle aria-label="Dark mode" aria-pressed="false">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>
        </button>
        <a id="userAvatarLink" class="np-avatar-btn" href="./login.html" aria-label="Account">
          <svg id="userAvatarFallback" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
          <span id="userAvatarInitials" class="np-avatar-initials hidden"></span>
        </a>
        <button class="np-icon-btn hidden" id="signOut" type="button" title="Sign out" aria-label="Sign out">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4H4v16h5M10 12h11m-5-5 5 5-5 5"/></svg>
        </button>
        <button id="mobileMenuBtn" aria-haspopup="dialog" class="np-icon-btn np-mobile-menu-btn" type="button" aria-label="Open menu">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
        </button>
      </div>
    </div>
  `;
  document.body.insertAdjacentHTML("beforeend", `
  <dialog class="np-search-modal-content glass" data-refract id="searchModal" aria-label="Search notes">
    <form action="./library.html" method="get">
      <div class="np-search-modal-input-wrap">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input id="cmdkInput" name="q" aria-label="Search notes" autofocus type="search" placeholder="Search notes, subjects, semesters...">
        <button type="button" id="closeSearch" class="np-icon-btn" aria-label="Close search">×</button>
      </div>
    </form>
  </dialog>
  <dialog class="np-mobile-drawer glass" data-refract id="mobileDrawer" aria-label="Navigation">
    <div class="np-mobile-drawer-header">
      <a class="np-logo" href="./index.html" aria-label="NotePilot home">
        <svg class="np-logo-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>
        <span>NotePilot</span>
      </a>
      <button class="np-icon-btn" type="button" id="mobileDrawerClose" aria-label="Close menu">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>
    <nav aria-label="Mobile">
      ${links("np-mobile-nav-link")}
      <button type="button" class="np-mobile-nav-link" aria-haspopup="dialog" aria-controls="branchPicker" data-branch-switch></button>
      <a class="np-mobile-nav-link" href="./download.html" data-nav="download">Download</a>
      <a class="np-mobile-nav-link" href="./login.html" id="mobileAuthLink">Sign in</a>
      <button class="np-mobile-nav-link hidden" type="button" id="mobileSignOut">Sign out</button>
    </nav>
  </dialog>
  `);
  syncCurrentPage();
  if (document.body.dataset.page !== "home") {
    header.insertAdjacentHTML("afterend", `
      <nav aria-label="Return navigation" class="return-nav">
        <a class="glass home-link" data-refract href="./index.html">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3 5 8l5 5"/></svg>
          Back to home
        </a>
      </nav>`);
  }
  updateAuthShell(user);
  initTheme();
  initMotion();
  initScrollNavigation(header);
  initInstall();
  const theme = header.querySelector("[data-theme-toggle]");
  theme.addEventListener("click", event => toggleTheme(event, theme));
  document.getElementById("mobileSignOut").addEventListener("click", onLogout);
  document.getElementById("signOut").addEventListener("click", onLogout);

  const drawer = document.getElementById("mobileDrawer");
  const search = document.getElementById("searchModal");
  const picker = initBranchPicker();
  const menuButton = document.getElementById("mobileMenuBtn");
  menuButton.onclick = () => openFrom(drawer, menuButton);
  document.getElementById("mobileDrawerClose").onclick = () => drawer.close();
  drawer.querySelector("nav").addEventListener("click", () => drawer.close());
  window.matchMedia("(min-width: 981px)").addEventListener("change", event => {
    if (event.matches) drawer.close();
  });
  for (const dialog of [drawer, search, picker]) {
    dialog.addEventListener("click", event => {
      const box = dialog.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right ||
          event.clientY < box.top || event.clientY > box.bottom) dialog.close();
    });
  }
  const trigger = document.getElementById("searchTrigger");
  const toggleSearch = () => {
    if (search.open) return search.close();
    trigger.setAttribute("aria-expanded", "true");
    openFrom(search, trigger);
  };
  trigger.onclick = toggleSearch;
  document.getElementById("closeSearch").onclick = () => search.close();
  search.addEventListener("close", () => trigger.setAttribute("aria-expanded", "false"));
  document.addEventListener("keydown", event => {
    if (!picker.open && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      drawer.close();
      if (!event.repeat) toggleSearch();
    }
  });
}
