import { groupSubjects } from "./modules/subjects.js";
import { initShellPage, showToast } from "./modules/app.js";
import { createNotePager, fetchBrowseNotes } from "./modules/notes.js";
import {
  populateCommonSelects,
  renderNotesGrid,
  renderSkeletons
} from "./modules/ui.js";
import { getNoteFileLinks, qs } from "./modules/utils.js";
import { SEMESTERS, CATEGORIES, getBranch } from "./modules/constants.js";

const elements = {
  notesGrid: qs("#notesGrid"),
  browseForm: qs("#browseForm"),
  searchInput: qs("#searchInput"),
  semesterFilter: qs("#semesterFilter"),
  categoryFilter: qs("#categoryFilter"),
};
const libraryLimit = 30;

function defaultActions(note) {
  const fileLinks = getNoteFileLinks(note);
  return [
    { label: "Note details", href: `./note.html?id=${note.id}`, variant: "button-secondary" },
    ...(fileLinks.openUrl ? [{ label: "Open PDF", href: fileLinks.openUrl, variant: "button-ghost", external: true }] : [])
  ];
}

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
});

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

async function loadBrowseResults(quiet = false) {
  const request = ++browseRequest;
  const semester = elements.semesterFilter.value;
  if (semesterLibrary?.semester === semester) {
    renderSemesterNotes();
    return;
  }
  semesterLibrary = null;
  selectedSubject = null;
  subjectPanel.hidden = subjectSummary.hidden = true;
  if (quiet !== true) renderSkeletons(elements.notesGrid, 6);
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

populateCommonSelects();
const params = new URLSearchParams(location.search);
elements.searchInput.value = params.get("q") || "";
const semester = params.get("semester");
const category = params.get("category");
if (SEMESTERS.includes(semester)) elements.semesterFilter.value = semester;
if (CATEGORIES.includes(category)) elements.categoryFilter.value = category;

elements.semesterFilter.addEventListener("change", () => elements.browseForm.requestSubmit());
elements.browseForm.addEventListener("submit", event => {
  event.preventDefault();
  const url = new URL(location.href);
  for (const [key, value] of [["q", elements.searchInput.value.trim()],
    ["semester", elements.semesterFilter.value], ["category", elements.categoryFilter.value]]) {
    if (!value || (key !== "q" && value === "all")) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  history.replaceState(null, "", url);
  loadBrowseResults();
});

document.addEventListener("branchchange", () => {
  // A semester cache and its subject selection belong to one branch.
  semesterLibrary = null;
  loadBrowseResults();
});

document.addEventListener("notechange", ({detail}) => {
  if (!detail.type) return;
  semesterLibrary = null;
  loadBrowseResults(true);
});
initShellPage({ onAuthResolved: loadBrowseResults });
