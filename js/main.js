import { initShellPage, showToast } from "./modules/app.js";
import {
  fetchBrowseNotes,
  fetchRecentNotes,
  fetchTrendingNotes
} from "./modules/notes.js";
import {
  populateCommonSelects,
  renderNotesGrid,
  renderSkeletons
} from "./modules/ui.js";
import {
  escapeHtml,
  formatNumber,
  getNoteFileLinks,
  summarizeFileSize,
  truncate,
  qs
} from "./modules/utils.js";
import { initTheme, toggleTheme } from "./modules/ui.js";

/* ------------------------------------------------------------------ */
/*  Element References                                                 */
/* ------------------------------------------------------------------ */
const elements = {
  recentGrid: qs("#recentGrid"),
  notesGrid: qs("#notesGrid"),
  browseForm: qs("#browseForm"),
  searchInput: qs("#searchInput"),
  semesterFilter: qs("#semesterFilter"),
  categoryFilter: qs("#categoryFilter"),
  heroNotesCount: qs("#heroNotesCount"),
  heroContributorsCount: qs("#heroContributorsCount"),
  heroSavedCount: qs("#heroSavedCount"),
  trendingSidebar: qs("#trendingSidebar"),
  trendingGrid: qs("#trendingGrid"),
  searchTrigger: qs("#searchTrigger"),
  searchModal: qs("#searchModal"),
  searchModalBackdrop: qs("#searchModalBackdrop"),
  cmdkInput: qs("#cmdkInput"),
  mobileMenuBtn: qs("#mobileMenuBtn"),
  mobileDrawer: qs("#mobileDrawer"),
  mobileDrawerBackdrop: qs("#mobileDrawerBackdrop"),
  mobileDrawerClose: qs("#mobileDrawerClose")
};

let currentUser = null;

/* ------------------------------------------------------------------ */
/*  Relative Time Formatter                                            */
/* ------------------------------------------------------------------ */
function timeAgo(value) {
  if (!value) return "";
  const date = value?.toDate ? value.toDate() : new Date(value);
  const diff = Date.now() - date.getTime();
  const seconds = Math.floor(diff / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 0) return `${days} day${days > 1 ? "s" : ""} ago`;
  if (hours > 0) return `${hours} hour${hours > 1 ? "s" : ""} ago`;
  if (minutes > 0) return `${minutes} min ago`;
  return "Just now";
}

/* ------------------------------------------------------------------ */
/*  Render: Recent Uploads as List Rows                                */
/* ------------------------------------------------------------------ */
function renderRecentList(container, notes) {
  if (!container) return;

  if (!notes.length) {
    container.innerHTML = `
      <div class="np-empty-state">
        <h3>No recent uploads yet</h3>
        <p>Upload the first PDF note to bring this section to life.</p>
      </div>`;
    return;
  }

  container.innerHTML = notes.map((note) => {
    const fileLinks = getNoteFileLinks(note);
    return `
      <a class="np-recent-item" href="./note.html?id=${escapeHtml(note.id)}">
        <div class="np-recent-icon">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
        </div>
        <div class="np-recent-info">
          <h4>${escapeHtml(note.title || "Untitled note")}</h4>
          <div class="np-recent-meta">
            <span>${escapeHtml(note.subject || note.category || "Notes")}</span>
            <span>${escapeHtml(note.semester || "")}</span>
            <span>${summarizeFileSize(note.fileSize)}</span>
          </div>
        </div>
        <span class="np-recent-time">${timeAgo(note.createdAt)}</span>
        <div class="np-recent-actions">
          ${fileLinks.openUrl ? `<button class="np-icon-btn" type="button" aria-label="Download" onclick="event.preventDefault(); event.stopPropagation(); window.open('${escapeHtml(fileLinks.openUrl)}','_blank');">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          </button>` : ""}
          <button class="np-icon-btn" type="button" aria-label="More" onclick="event.preventDefault(); event.stopPropagation();">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>
          </button>
        </div>
      </a>`;
  }).join("");
}

/* ------------------------------------------------------------------ */
/*  Render: Trending Sidebar Items                                     */
/* ------------------------------------------------------------------ */
function renderTrendingSidebar(container, notes) {
  if (!container) return;

  if (!notes.length) {
    container.innerHTML = `<p style="font-size:0.84rem;color:var(--text-tertiary)">No trending notes yet.</p>`;
    return;
  }

  container.innerHTML = notes.slice(0, 5).map((note) => `
    <a class="np-trending-item" href="./note.html?id=${escapeHtml(note.id)}">
      <span class="np-trending-badge">PDF</span>
      <div class="np-trending-info">
        <h4>${escapeHtml(truncate(note.title || "Untitled", 32))}</h4>
        <span>${summarizeFileSize(note.fileSize)} · ${formatNumber(note.downloadCount || note.likeCount || 0)} views</span>
      </div>
    </a>
  `).join("");
}

/* ------------------------------------------------------------------ */
/*  Render: Skeleton Loading                                           */
/* ------------------------------------------------------------------ */
function renderListSkeletons(container, count = 4) {
  if (!container) return;
  container.innerHTML = Array.from({ length: count }, () =>
    `<div class="np-skeleton-list-item"></div>`
  ).join("");
}

/* ------------------------------------------------------------------ */
/*  Semester Counts                                                    */
/* ------------------------------------------------------------------ */
function updateSemesterCounts(notes) {
  const counts = {};
  notes.forEach((note) => {
    const sem = note.semester || "";
    if (sem) counts[sem] = (counts[sem] || 0) + 1;
  });

  for (let i = 1; i <= 8; i++) {
    const el = qs(`#sem${i}Count`);
    if (el) {
      const count = counts[`Semester ${i}`] || 0;
      el.textContent = `${count} note${count !== 1 ? "s" : ""}`;
    }
  }
}

/* ------------------------------------------------------------------ */
/*  Hero Stats                                                         */
/* ------------------------------------------------------------------ */
function defaultActions(note) {
  const fileLinks = getNoteFileLinks(note);
  return [
    { label: "View Details", href: `./note.html?id=${note.id}`, variant: "button-primary" },
    ...(fileLinks.openUrl ? [{ label: "Open PDF", href: fileLinks.openUrl, variant: "button-secondary", external: true }] : [])
  ];
}

function updateHeroStats(allNotes, trendingNotes) {
  const contributorCount = new Set(allNotes.map((n) => n.uploaderId).filter(Boolean)).size;
  const savedCount = allNotes.reduce((sum, n) => sum + Number(n.bookmarkCount || n.downloadCount || 0), 0);

  if (elements.heroNotesCount) elements.heroNotesCount.textContent = formatNumber(allNotes.length);
  if (elements.heroContributorsCount) elements.heroContributorsCount.textContent = formatNumber(contributorCount);
  if (elements.heroSavedCount) elements.heroSavedCount.textContent = formatNumber(savedCount);
}

/* ------------------------------------------------------------------ */
/*  Fallback                                                           */
/* ------------------------------------------------------------------ */
function renderHomeFallback(message) {
  renderRecentList(elements.recentGrid, []);
  renderNotesGrid(elements.notesGrid, [], {
    emptyTitle: "Connect Firebase to load the library",
    emptyText: message
  });
  renderTrendingSidebar(elements.trendingSidebar, []);
}

/* ------------------------------------------------------------------ */
/*  Browse (Search)                                                    */
/* ------------------------------------------------------------------ */
async function loadBrowseResults() {
  renderSkeletons(elements.notesGrid, 6);

  const notes = await fetchBrowseNotes({
    search: elements.searchInput.value,
    semester: elements.semesterFilter.value,
    category: elements.categoryFilter.value,
    limitCount: 30
  });

  renderNotesGrid(elements.notesGrid, notes, {
    emptyTitle: "No matching notes yet",
    emptyText: "Try a broader keyword or remove a filter to explore more uploads.",
    actionsBuilder: defaultActions
  });

  return notes;
}

/* ------------------------------------------------------------------ */
/*  Load Home Data                                                     */
/* ------------------------------------------------------------------ */
async function loadHome() {
  renderListSkeletons(elements.recentGrid, 4);
  renderSkeletons(elements.notesGrid, 6);
  renderListSkeletons(elements.trendingSidebar, 3);

  const [trendingNotes, recentNotes, browseNotes] = await Promise.all([
    fetchTrendingNotes(5),
    fetchRecentNotes(6),
    fetchBrowseNotes({ limitCount: 30 })
  ]);

  renderRecentList(elements.recentGrid, recentNotes);
  renderTrendingSidebar(elements.trendingSidebar, trendingNotes);

  renderNotesGrid(elements.notesGrid, browseNotes, {
    emptyTitle: "No notes in the library yet",
    emptyText: "Create the first upload to seed your campus note hub.",
    actionsBuilder: defaultActions
  });

  updateHeroStats(browseNotes, trendingNotes);
  updateSemesterCounts(browseNotes);
}

/* ------------------------------------------------------------------ */
/*  Search Modal (Cmd+K)                                               */
/* ------------------------------------------------------------------ */
function openSearchModal() {
  elements.searchModal?.classList.add("is-open");
  elements.cmdkInput?.focus();
}

function closeSearchModal() {
  elements.searchModal?.classList.remove("is-open");
}

elements.searchTrigger?.addEventListener("click", openSearchModal);
elements.searchModalBackdrop?.addEventListener("click", closeSearchModal);

document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "k") {
    e.preventDefault();
    openSearchModal();
  }
  if (e.key === "Escape") {
    closeSearchModal();
    closeMobileDrawer();
  }
});

elements.cmdkInput?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    closeSearchModal();
    if (elements.searchInput) {
      elements.searchInput.value = elements.cmdkInput.value;
      elements.browseForm?.dispatchEvent(new Event("submit"));
      qs("#browse-section")?.scrollIntoView({ behavior: "smooth" });
    }
  }
});

/* ------------------------------------------------------------------ */
/*  Mobile Drawer                                                      */
/* ------------------------------------------------------------------ */
function openMobileDrawer() {
  elements.mobileDrawer?.classList.add("is-open");
  elements.mobileDrawerBackdrop?.classList.add("is-visible");
}

function closeMobileDrawer() {
  elements.mobileDrawer?.classList.remove("is-open");
  elements.mobileDrawerBackdrop?.classList.remove("is-visible");
}

elements.mobileMenuBtn?.addEventListener("click", openMobileDrawer);
elements.mobileDrawerClose?.addEventListener("click", closeMobileDrawer);
elements.mobileDrawerBackdrop?.addEventListener("click", closeMobileDrawer);

/* ------------------------------------------------------------------ */
/*  Theme Toggle                                                       */
/* ------------------------------------------------------------------ */
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-theme-toggle]")) {
    toggleTheme();
  }
});

/* ------------------------------------------------------------------ */
/*  Semester Card Click → Set Filter                                   */
/* ------------------------------------------------------------------ */
document.querySelectorAll(".np-semester-card").forEach((card) => {
  card.addEventListener("click", (e) => {
    e.preventDefault();
    const semester = card.dataset.semester;
    if (elements.semesterFilter && semester) {
      elements.semesterFilter.value = semester;
      document.querySelectorAll(".np-semester-card").forEach(c => c.classList.remove("is-active"));
      card.classList.add("is-active");
      loadBrowseResults().catch(() => {});
      qs("#browse-section")?.scrollIntoView({ behavior: "smooth" });
    }
  });
});

/* ------------------------------------------------------------------ */
/*  Form Submit                                                        */
/* ------------------------------------------------------------------ */
elements.browseForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    await loadBrowseResults();
  } catch (error) {
    showToast(error.message, "error");
  }
});

/* ------------------------------------------------------------------ */
/*  Init                                                               */
/* ------------------------------------------------------------------ */
initShellPage("home", {
  onAuthResolved: async (user) => {
    currentUser = user;
    void currentUser;
    populateCommonSelects();

    // Update auth UI in topbar
    const avatarLink = qs("#userAvatarLink");
    const avatarFallback = qs("#userAvatarFallback");
    const avatarInitials = qs("#userAvatarInitials");
    const mobileAuthLink = qs("#mobileAuthLink");

    if (user) {
      if (avatarLink) avatarLink.href = "./dashboard.html";
      if (avatarFallback) avatarFallback.classList.add("hidden");
      if (avatarInitials) {
        avatarInitials.classList.remove("hidden");
        const initials = (user.displayName || "S")
          .split(/\s+/)
          .slice(0, 2)
          .map(w => w[0]?.toUpperCase())
          .join("") || "NP";
        avatarInitials.textContent = initials;
      }
      if (mobileAuthLink) {
        mobileAuthLink.textContent = "Dashboard";
        mobileAuthLink.href = "./dashboard.html";
      }
    }

    try {
      await loadHome();
    } catch (error) {
      renderHomeFallback(error.message);
      showToast(error.message, "error");
    }
  }
});
