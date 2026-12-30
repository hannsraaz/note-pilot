import { initShellPage, showToast } from "./modules/app.js";
import { fetchLibrarySummary } from "./modules/notes.js";
import {
  escapeHtml,
  formatNumber,
  getNoteFileLinks,
  summarizeFileSize,
  truncate,
  qs
} from "./modules/utils.js";
import { SEMESTERS } from "./modules/constants.js";

const recent = qs("#recentGrid");
const trending = qs("#trendingSidebar");
const semesterRow = qs("#semesterRow");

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
      <div class="np-empty-state glass panel" data-refract>
        <h3>No recent uploads yet</h3>
        <p>New PDFs will appear here as students upload them.</p>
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
          ${fileLinks.openUrl ? `<button class="np-icon-btn" type="button" aria-label="Open PDF" onclick="event.preventDefault(); event.stopPropagation(); window.open('${escapeHtml(fileLinks.openUrl)}','_blank');">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          </button>` : ""}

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
    container.innerHTML = `<p style="font-size:0.84rem;color:var(--text-tertiary)">No notes to rank yet.</p>`;
    return;
  }

  container.innerHTML = notes.slice(0, 5).map((note) => `
    <a class="np-trending-item" data-live-id="${escapeHtml(note.id)}" href="./note.html?id=${escapeHtml(note.id)}">
      <span class="np-trending-badge">PDF</span>
      <div class="np-trending-info">
        <h4>${escapeHtml(truncate(note.title || "Untitled", 32))}</h4>
        <span>${summarizeFileSize(note.fileSize)}${note.likeCount != null ? ` · <span data-likes>${formatNumber(note.likeCount)} ${Number(note.likeCount) === 1 ? "like" : "likes"}</span>` : ""}</span>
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

let summaryRequest = 0;
async function loadSummary(quiet = false) {
  const request = ++summaryRequest;
  if (quiet !== true) {
    for (const count of document.querySelectorAll("#semesterRow span")) count.textContent = "—";
    renderListSkeletons(recent, 4);
    renderListSkeletons(trending, 3);
  }
  try {
    const page = await fetchLibrarySummary();
    if (request !== summaryRequest) return;
    if (semesterRow) {
      for (const card of semesterRow.children) {
        const count = page.stats?.semesters?.[card.dataset.semester] || 0;
        card.querySelector("span").textContent = page.legacy && page.notes.length === 30
          ? "Browse notes" : count + (count === 1 ? " note" : " notes");
      }
    } else {
      renderRecentList(recent, page.notes.slice(0, 6));
      renderTrendingSidebar(trending, page.trending || []);
    }
  } catch (error) {
    if (request !== summaryRequest || quiet === true) return;
    renderRecentList(recent, []);
    renderTrendingSidebar(trending, []);
    for (const count of document.querySelectorAll("#semesterRow span")) count.textContent = "Browse notes";
    showToast(error.message, "error");
  }
}

if (semesterRow) {
  semesterRow.innerHTML = SEMESTERS.map(semester => `
    <a class="np-semester-card glass panel" data-refract href="./library.html?semester=${encodeURIComponent(semester)}" data-semester="${semester}">
      <strong>${semester}</strong>
      <span>—</span>
    </a>`).join("");
}

// Preserve bookmarks shared before the library was split into pages.
if (!semesterRow && (location.hash === "#browse-section" || new URLSearchParams(location.search).has("q"))) {
  location.replace("./library.html" + location.search);
} else if (!semesterRow && location.hash === "#semester-section") {
  location.replace("./semesters.html");
} else {
  document.addEventListener("notechange", ({detail}) => { if (detail.type) loadSummary(true); });
  document.addEventListener("branchchange", loadSummary);
  initShellPage({ onAuthResolved: loadSummary });
}
