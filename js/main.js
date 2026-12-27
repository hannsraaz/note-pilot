import { groupSubjects } from "./modules/subjects.js";
import { initShellPage, showToast } from "./modules/app.js";
import { createNotePager, fetchBrowseNotes } from "./modules/notes.js";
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
import { SEMESTERS, getBranch } from "./modules/constants.js";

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
  trendingGrid: qs("#trendingGrid")
};

const libraryLimit = 30;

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
    <a class="np-trending-item" href="./note.html?id=${escapeHtml(note.id)}">
      <span class="np-trending-badge">PDF</span>
      <div class="np-trending-info">
        <h4>${escapeHtml(truncate(note.title || "Untitled", 32))}</h4>
        <span>${summarizeFileSize(note.fileSize)}${note.likeCount != null ? ` · ${formatNumber(note.likeCount)} ${Number(note.likeCount) === 1 ? "like" : "likes"}` : ""}</span>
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
function updateSemesterCounts(counts) {
  document.querySelectorAll(".np-semester-card").forEach((card) => {
    const count = counts[card.dataset.semester] || 0;
    card.querySelector("span").textContent = count + (count === 1 ? " note" : " notes");
  });
}

/* ------------------------------------------------------------------ */
/*  Hero Stats                                                         */
/* ------------------------------------------------------------------ */
function defaultActions(note) {
  const fileLinks = getNoteFileLinks(note);
  return [
    { label: "Note details", href: `./note.html?id=${note.id}`, variant: "button-secondary" },
    ...(fileLinks.openUrl ? [{ label: "Open PDF", href: fileLinks.openUrl, variant: "button-ghost", external: true }] : [])
  ];
}

function renderHomeFallback(message) {
  renderRecentList(elements.recentGrid, []);
  if (!browseRequest) renderNotesGrid(elements.notesGrid, [], {
    emptyTitle: "Couldn’t load the library",
    emptyText: message
  });
  renderTrendingSidebar(elements.trendingSidebar, []);
}

function updateHomeSummary(page) {
  if (page.error) {
    renderHomeFallback(page.error.message);
    showToast(page.error.message, "error");
    return;
  }
  renderRecentList(elements.recentGrid, page.notes.slice(0, 6));
  renderTrendingSidebar(elements.trendingSidebar, page.trending);
  const stats = page.stats;
  elements.heroNotesCount.textContent = formatNumber(stats.total);
  elements.heroContributorsCount.textContent = formatNumber(stats.contributors);
  elements.heroSavedCount.textContent = formatNumber(stats.downloads);
  if (page.legacy && page.notes.length === libraryLimit) {
    qs("#overviewTitle").textContent = "Latest 30 uploads";
    for (const card of document.querySelectorAll(".np-semester-card")) {
      card.querySelector("span").textContent = "Browse notes";
    }
  } else {
    updateSemesterCounts(stats.semesters);
  }
}

/* ------------------------------------------------------------------ */
/*  Browse (Search)                                                    */
/* ------------------------------------------------------------------ */
let browseRequest = 0;
let semesterLibrary = null;
let selectedSubject = null;
const subjectPanel = qs("#subjectPanel");
const subjectChoices = qs("#subjectChoices");
const subjectSummary = qs("#subjectSummary");

function renderSubjects(semester, notes) {
  const { groups: subjects } = semesterLibrary;
  const choices = [...subjects.values()].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true })
  );
  choices.unshift({ key: null, name: "All subjects", count: notes.length });
  qs("#subjectHeading").textContent = semester + " subjects";
  subjectChoices.replaceChildren();
  for (const { key, name, count } of choices) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-pressed", String(key === null));
    const badge = document.createElement("span");
    badge.textContent = count;
    button.append(name, " ", badge);
    button.addEventListener("click", () => {
      selectedSubject = key === null ? null : { key, name };
      for (const other of subjectChoices.children) {
        other.setAttribute("aria-pressed", String(other === button));
      }
      elements.searchInput.value = "";
      elements.categoryFilter.value = "all";
      renderSemesterNotes();
    });
    subjectChoices.append(button);
  }
  subjectPanel.hidden = !notes.length;
}

const moreNotes = qs("#moreNotes");
const loadLibrary = createNotePager(moreNotes, (notes, page) => {
  renderNotesGrid(elements.notesGrid, notes, {
    emptyTitle: "No matching notes yet",
    emptyText: page.stats?.total === 0 && getBranch() ? "No notes in this branch yet. Choose another branch or upload the first note." : "Try another search or category.",
    actionsBuilder: defaultActions
  });
}, updateHomeSummary);

// The subject picker needs the whole semester. Page its matches locally.
let semesterLimit = libraryLimit;
moreNotes.addEventListener("click", () => {
  if (semesterLibrary) renderSemesterNotes(semesterLimit + libraryLimit);
});

function renderSemesterNotes(limit = libraryLimit) {
  semesterLimit = limit;
  const { semester, notes } = semesterLibrary;
  const search = elements.searchInput.value.trim().toLowerCase();
  const category = elements.categoryFilter.value;
  const matchingSubjects = new Set();
  if (search) {
    for (const group of semesterLibrary.groups.values()) {
      if ([...group.labels.keys()].some(label => label.toLowerCase().includes(search))) {
        matchingSubjects.add(group.key);
      }
    }
  }
  const matches = notes.filter(note => {
    const group = semesterLibrary.byNote.get(note);
    if (selectedSubject && group.key !== selectedSubject.key) return false;
    if (category !== "all" && note.category !== category) return false;
    return !search || matchingSubjects.has(group.key) || [note.title, note.subject, note.description, note.category, note.semester,
      note.tags?.join(" "), note.searchText].join(" ").toLowerCase().includes(search);
  });
  subjectSummary.textContent = (selectedSubject?.name || "All subjects") + " · " +
    matches.length + (matches.length === 1 ? " note" : " notes");
  subjectSummary.hidden = !notes.length;
  moreNotes.hidden = matches.length <= limit;
  renderNotesGrid(elements.notesGrid, matches.slice(0, limit), {
    emptyTitle: notes.length ? "No matching notes" : "No notes in " + semester + " yet",
    emptyText: notes.length ? "Try another search or category." : "Subjects appear here when students upload notes.",
    actionsBuilder: defaultActions
  });
}

async function loadBrowseResults() {
  const request = ++browseRequest;
  const semester = elements.semesterFilter.value;
  if (semesterLibrary?.semester === semester) {
    renderSemesterNotes();
    return;
  }
  semesterLibrary = null;
  selectedSubject = null;
  subjectPanel.hidden = subjectSummary.hidden = true;
  renderSkeletons(elements.notesGrid, 6);
  if (semester === "all") {
    return loadLibrary("/api/notes", {
      branch: getBranch(),
      search: elements.searchInput.value.trim(),
      category: elements.categoryFilter.value
    });
  }
  loadLibrary.reset();
  try {
    const notes = await fetchBrowseNotes({ semester, limitCount: "all" });
    if (request !== browseRequest) return;
    semesterLibrary = { semester, notes, ...groupSubjects(notes) };
    renderSubjects(semester, notes);
    renderSemesterNotes();
  } catch (error) {
    if (request !== browseRequest) return;
    renderNotesGrid(elements.notesGrid, [], {
      emptyTitle: "Couldn’t load notes",
      emptyText: "Select Search to try again."
    });
    showToast(error.message, "error");
  }
}

/* ------------------------------------------------------------------ */
/*  Load Home Data                                                     */
/* ------------------------------------------------------------------ */
function loadHome(summaryOnly = !!browseRequest) {
  renderListSkeletons(elements.recentGrid, 4);
  renderListSkeletons(elements.trendingSidebar, 3);
  if (!summaryOnly) renderSkeletons(elements.notesGrid, 6);
  return loadLibrary("/api/notes", { summary: "true", branch: getBranch() }, { summaryOnly });
}

/* ------------------------------------------------------------------ */
/*  Semester navigation                                                */
/* ------------------------------------------------------------------ */
populateCommonSelects();
const semesterRow = qs("#semesterRow");
semesterRow.innerHTML = SEMESTERS.map((semester, index) => `
  <a class="np-semester-card glass panel" data-refract href="#browse-section" data-semester="${semester}">
    <i aria-hidden="true"></i>
    <strong>${semester}</strong>
    <span id="sem${index + 1}Count">—</span>
  </a>
`).join("");

function syncSemesterSelection() {
  for (const card of semesterRow.children) {
    const selected = card.dataset.semester === elements.semesterFilter.value;
    card.classList.toggle("is-active", selected);
    if (selected) card.setAttribute("aria-current", "true");
    else card.removeAttribute("aria-current");
  }
}

elements.semesterFilter.addEventListener("change", () => {
  syncSemesterSelection();
  elements.browseForm.requestSubmit();
});

document.querySelectorAll(".np-semester-card, .np-view-all").forEach((link) => {
  link.addEventListener("click", () => {
    elements.searchInput.value = "";
    elements.categoryFilter.value = "all";
    semesterLibrary = null;
    elements.semesterFilter.value = link.dataset.semester || "all";
    syncSemesterSelection();
    elements.browseForm.requestSubmit();
  });
});

/* ------------------------------------------------------------------ */
/*  Form Submit                                                        */
/* ------------------------------------------------------------------ */
elements.browseForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  await loadBrowseResults();
});

/* ------------------------------------------------------------------ */
/*  Init                                                               */
/* ------------------------------------------------------------------ */
let activeBranch;
initShellPage({
  onAuthResolved: async () => {
    const picker = qs("#branchPicker");
    if (picker.open) await new Promise(resolve => picker.addEventListener("close", resolve, { once: true }));
    activeBranch = getBranch();
    const home = loadHome();
    const query = new URLSearchParams(location.search).get("q");
    if (query && !browseRequest) {
      elements.searchInput.value = query;
      elements.browseForm.requestSubmit();
    }
    await home;
  }
});

// Discard the old branch's cursors, subjects and in-flight semester responses.
qs("#branchPicker").addEventListener("close", () => {
  if (activeBranch === undefined || activeBranch === getBranch()) return;
  activeBranch = getBranch();
  browseRequest++;
  semesterLibrary = null;
  selectedSubject = null;
  subjectPanel.hidden = subjectSummary.hidden = true;
  loadLibrary.reset();
  for (const counter of [elements.heroNotesCount, elements.heroContributorsCount, elements.heroSavedCount,
    ...semesterRow.querySelectorAll("span")]) counter.textContent = "—";
  const filtered = elements.semesterFilter.value !== "all" ||
    elements.categoryFilter.value !== "all" || elements.searchInput.value.trim();
  loadHome(Boolean(filtered));
  if (filtered) loadBrowseResults();
});
