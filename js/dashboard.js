import { initShellPage, setLoading, showToast } from "./modules/app.js";
import { getUserProfile } from "./modules/auth.js";
import {
  createNotePager,
  renderBranchFields,
  toggleSavedNote,
  updateNoteRecord
} from "./modules/notes.js";
import { deletePublishedNote } from "./modules/storage.js";
import {
  paintAvatar,
  populateCommonSelects,
  renderNotesGrid
} from "./modules/ui.js";
import { formatNumber, parseTags, qs } from "./modules/utils.js";

const uploadsGrid = qs("#uploadsGrid");
const savedGrid = qs("#savedGrid");
const editModal = qs("#editModal");
const editForm = qs("#editNoteForm");
const closeEditModalButton = qs("#closeEditModal");
const cancelEditModalButton = qs("#cancelEditModal");

let activeUser = null;
let uploadsCache = [];

function updateProfileCard(user, profile) {
  qs("#profileName").textContent = user.displayName || profile?.displayName || "Student Dashboard";
  qs("#profileEmail").textContent = user.email || profile?.email || "No email available";
  paintAvatar(qs("#profileAvatar"), {
    name: user.displayName || profile?.displayName || "Student",
    photoURL: user.photoURL || profile?.photoURL
  });
}

function updateStats(stats) {
  qs("#statUploads").textContent = formatNumber(stats.total);
  qs("#statLikes").textContent = formatNumber(stats.likes);
  qs("#statDownloads").textContent = formatNumber(stats.downloads);
}

function uploadActions(note) {
  return [
    { label: "Open", href: `./note.html?id=${note.id}`, variant: "button-secondary" },
    { label: "Edit", action: "edit", noteId: note.id, variant: "button-secondary" },
    { label: "Hold to delete", action: "delete", noteId: note.id, variant: "button-ghost" }
  ];
}

function savedActions(note) {
  return [
    { label: "Open", href: `./note.html?id=${note.id}`, variant: "button-secondary" },
    { label: "Unsave", action: "unsave", noteId: note.id, variant: "button-secondary" }
  ];
}

function openEditModal(note) {
  renderBranchFields(editForm, note.branches || []);
  qs("#editNoteId").value = note.id;
  qs("#editTitle").value = note.title || "";
  qs("#editSubject").value = note.subject || "";
  qs("#editSemester").value = note.semester || "";
  qs("#editCategory").value = note.category || "";
  qs("#editDescription").value = note.description || "";
  qs("#editTags").value = (note.tags || []).join(", ");
  editModal.classList.add("is-open");
  editModal.setAttribute("aria-hidden", "false");
}

function closeEditModal() {
  editModal.classList.remove("is-open");
  editModal.setAttribute("aria-hidden", "true");
}

const loadUploads = createNotePager(qs("#moreUploads"), (uploads, page) => {
  uploadsCache = uploads;
  if (page.stats) updateStats(page.stats);
  renderNotesGrid(uploadsGrid, uploads, {
    emptyTitle: "No uploads yet",
    emptyText: "Select Upload notes to share a PDF with your class.",
    actionsBuilder: uploadActions
  });
});

const loadSaved = createNotePager(qs("#moreSaved"), (savedNotes, page) => {
  if (page.stats) qs("#statSaved").textContent = formatNumber(page.stats.total);
  const unavailable = page.hasMore || page.stats?.total > 0;
  renderNotesGrid(savedGrid, savedNotes, {
    emptyTitle: unavailable ? "No available notes on this page" : "No saved notes yet",
    emptyText: page.hasMore ? "Load more to check your remaining bookmarks." :
      unavailable ? "The original notes may have been removed." : "Select Bookmark on a note to save it here.",
    actionsBuilder: savedActions
  });
});

async function loadDashboard(user) {
  const [profile] = await Promise.all([
    getUserProfile(user.uid),
    loadSaved(`/api/users/${user.uid}/saved`, { summary: "true" }, { requiresAuth: true }),
    loadUploads(`/api/users/${user.uid}/uploads`, { summary: "true" })
  ]);

  updateProfileCard(user, profile);
}

qs("#uploadsGrid")?.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-note-action]");

  if (!button || !activeUser) {
    return;
  }

  const note = uploadsCache.find((item) => item.id === button.dataset.noteId);

  if (!note) {
    return;
  }

  if (button.dataset.noteAction === "edit") {
    openEditModal(note);
    return;
  }

  if (button.dataset.noteAction === "delete") {
    const linked = note.storageProvider === "google-drive-link";
    const confirmed = window.confirm(linked ? "Remove this note? The original PDF will stay in Google Drive." : "Delete this note? After the note is removed, NotePilot will try to permanently delete its PDF from Google Drive.");

    if (!confirmed) {
      return;
    }

    try {
      setLoading(true, "Deleting your note...");

      const warning = await deletePublishedNote(note, activeUser.uid);
      if (warning) {
        showToast(`Note deleted. ${warning} Check the file in Drive.`, "error");
      } else {
        showToast(linked ? "Note removed. The Drive PDF is unchanged." : "Note and PDF deleted.", "success");
      }
      try {
        await loadDashboard(activeUser);
      } catch {
        showToast("Note deleted, but the dashboard could not refresh. Reload the page.", "error");
      }
    } catch (error) {
      showToast(`${error.message} PDF deletion was not attempted. Refresh to check the note.`, "error");
    } finally {
      setLoading(false);
    }
  }
});

qs("#savedGrid")?.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-note-action='unsave']");

  if (!button || !activeUser) {
    return;
  }

  try {
    setLoading(true, "Updating your saved notes...");
    const id = button.dataset.noteId;
    const saved = await toggleSavedNote(id, activeUser.uid);
    if (saved) {
      showToast("This note is still saved. Refresh to check your bookmarks.", "error");
      return;
    }
    loadSaved.remove(id);
    showToast("Saved note removed.", "success");
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    setLoading(false);
  }
});

editForm?.addEventListener("submit", async (event) => {
  event.preventDefault();

  if (!activeUser) {
    return;
  }

  const formData = new FormData(editForm);
  const branches = formData.getAll("branches");
  if (!branches.length) {
    editForm.querySelector('[name="branches"]').focus();
    showToast("Select at least one branch.", "error");
    return;
  }

  try {
    setLoading(true, "Saving note changes...");
    await updateNoteRecord(
      String(formData.get("noteId")),
      {
        title: String(formData.get("title") || ""),
        subject: String(formData.get("subject") || ""),
        branches,
        semester: String(formData.get("semester") || ""),
        category: String(formData.get("category") || ""),
        description: String(formData.get("description") || ""),
        tags: parseTags(String(formData.get("tags") || ""))
      },
      activeUser.uid
    );
    closeEditModal();
    await loadDashboard(activeUser);
    showToast("Note updated successfully.", "success");
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    setLoading(false);
  }
});

closeEditModalButton?.addEventListener("click", closeEditModal);
cancelEditModalButton?.addEventListener("click", closeEditModal);
editModal?.addEventListener("click", (event) => {
  if (event.target === editModal) {
    closeEditModal();
  }
});

const collections = document.querySelectorAll(".segments button");
for (const choice of collections) {
  choice.addEventListener("click", () => {
    for (const button of collections) {
      const selected = choice === button;
      button.setAttribute("aria-pressed", String(selected));
      const grid = document.getElementById(button.getAttribute("aria-controls"));
      grid.hidden = !selected;
      grid.nextElementSibling.hidden = !selected;
    }
  });
}

initShellPage({
  requireAuth: true,
  onAuthResolved: async (user) => {
    if (!user) {
      return;
    }

    activeUser = user;
    populateCommonSelects();

    try {
      await loadDashboard(user);
    } catch (error) {
      showToast(error.message, "error");
    }
  }
});
