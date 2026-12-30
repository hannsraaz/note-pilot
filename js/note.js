import { interaction } from "./modules/sync.js";
import { getStoredUser } from "./modules/api.js";
import { initShellPage, showToast } from "./modules/app.js";
import {
  addCommentToNote,
  deleteCommentFromNote,
  createCommentPager,
  fetchNoteById,
  fetchRelatedNotes,
  getUserEngagementState,
  recordNoteDownload,
  setInteraction
} from "./modules/notes.js";
import {
  paintAvatar,
  renderComments,
  renderNotesGrid
} from "./modules/ui.js";
import { escapeHtml, formatDate, getNoteFileLinks, getQueryParam, qs } from "./modules/utils.js";

const noteId = getQueryParam("id");
const likeButton = qs("#likeButton");
const saveButton = qs("#saveButton");
const downloadButton = qs("#downloadPdfButton");
const openButton = qs("#openPdfButton");
const previewFrame = qs("#notePreviewFrame");
const previewFallback = qs("#previewFallback");
const relatedNotesGrid = qs("#relatedNotesGrid");
const commentsList = qs("#commentsList");
const moreComments = qs("#moreComments");
const commentStatus = qs("#commentStatus");
const commentForm = qs("#commentForm");
const commentText = qs("#commentText");

let activeUser = null;
let currentNote = null;
let currentEngagement = { liked: false, saved: false };

function updateEngagementButtons() {
  likeButton.setAttribute("aria-pressed", String(currentEngagement.liked));
  likeButton.querySelector("span").textContent = currentEngagement.liked ? "Liked" : "Like";
  saveButton.setAttribute("aria-pressed", String(currentEngagement.saved));
  saveButton.textContent = currentEngagement.saved ? "Saved" : "Bookmark";
}

function updateNoteUI(note) {
  qs("#noteBadge").textContent = `${note.category} | ${note.semester}`;
  qs("#noteTitle").textContent = note.title;
  qs("#noteDescription").textContent = note.description;
  qs("#detailSubject").textContent = note.subject;
  qs("#detailSemester").textContent = note.semester;
  qs("#detailCategory").textContent = note.category;
  qs("#detailDate").textContent = formatDate(note.createdAt);
  qs("#detailLikes").textContent = String(note.likeCount || 0);
  qs("#detailBookmarks").textContent = String(note.bookmarkCount || 0);
  qs("#detailDownloads").textContent = String(note.downloadCount || 0);
  qs("#uploaderName").textContent = note.uploaderName || "Student";
  paintAvatar(qs("#uploaderAvatar"), {
    name: note.uploaderName || "Student",
    photoURL: note.uploaderPhotoURL
  });

  qs("#noteTags").innerHTML = (note.tags || [])
    .map((tag) => `<span class="tag-chip">#${escapeHtml(tag)}</span>`)
    .join("");

  const fileLinks = getNoteFileLinks(note);

  openButton.href = fileLinks.openUrl || "#";
  downloadButton.href = fileLinks.downloadUrl || "#";

  if (fileLinks.previewUrl) {
    if (previewFrame.getAttribute("src") !== fileLinks.previewUrl) previewFrame.src = fileLinks.previewUrl;
    previewFrame.classList.remove("hidden");
    previewFallback.classList.add("hidden");
  } else {
    previewFrame.removeAttribute("src");
    previewFrame.classList.add("hidden");
    previewFallback.classList.remove("hidden");
  }
}

const discussion = createCommentPager(noteId, (comments, { loading, finished, failed }) => {
  moreComments.hidden = finished || (loading && !comments.length);
  moreComments.disabled = loading;
  moreComments.textContent = failed ? "Retry" : "Load More Comments";
  const shown = comments.length ? `${comments.length} ${comments.length === 1 ? "comment" : "comments"} shown` : "";
  commentStatus.textContent = failed ? "Could not load comments. Try again." : loading ? "Loading comments…" : shown;
  if (!comments.length && !finished) commentsList.replaceChildren();
  else renderComments(commentsList, comments, activeUser?.uid);
});

moreComments.addEventListener("click", discussion.load);

const actions = {};
let revision = 0;
let latestRead = 0;
function prepareAction(key, button, field, selector) {
  const uid = activeUser.uid;
  actions[key] = interaction({
    key, initial:currentEngagement[key], count:currentNote[field],
    online:() => navigator.onLine !== false,
    write(value) {
      if (uid !== getStoredUser()?.uid) throw Object.assign(new Error("Please sign in again."), {status:401});
      return setInteraction(noteId, key, value);
    },
    paint(value, count, pending) {
      currentEngagement[key] = value;
      currentNote[field] = count;
      button.setAttribute("aria-busy", String(pending));
      button.setAttribute("aria-pressed", String(value));
      qs(selector).textContent = String(count);
      updateEngagementButtons();
    },
    failed(error) { showToast(error.message, "error"); }
  });
  button.disabled = false;
}

async function refreshEngagementState() {
  if (!activeUser || !currentNote) return;
  const start = revision;
  const request = ++latestRead;
  try {
    const state = await getUserEngagementState(noteId, activeUser.uid);
    if (request !== latestRead || start !== revision) return;
    if (actions.liked) {
      for (const action of Object.values(actions)) action.merge({...state,version:currentNote._updateTime});
    } else {
      currentEngagement = state;
      prepareAction("liked", likeButton, "likeCount", "#detailLikes");
      prepareAction("saved", saveButton, "bookmarkCount", "#detailBookmarks");
      updateEngagementButtons();
    }
  } catch { showToast("Could not sync your bookmarks and likes. Reconnect to retry.", "error"); }
}

window.addEventListener("online", () => {
  for (const action of Object.values(actions)) action.resume();
  if (!actions.liked) void refreshEngagementState();
});

let metadataRequest = 0;
document.addEventListener("notechange", async ({detail:event}) => {
  if (!currentNote || (event.id !== noteId && event.type !== "resume")) return;
  if (event.type === "delete") {
    likeButton.disabled = saveButton.disabled = true;
    showToast("This note has been removed.", "error");
    return;
  }
  if (event.type === "edit" || event.type === "resume") {
    const request = ++metadataRequest;
    const start = revision;
    const note = await fetchNoteById(noteId);
    if (!note || request !== metadataRequest) return;
    if (start !== revision) {
      for (const key of ["likeCount","bookmarkCount","downloadCount"]) note[key] = currentNote[key];
    }
    currentNote = note;
    updateNoteUI(note);
    for (const action of Object.values(actions)) action.merge({...note, version:note._updateTime});
    if (event.type === "resume") {
      void refreshEngagementState();
      void discussion.refresh();
    }
    return;
  }
  revision++;
  if (event.removed) discussion.remove(event.removed);
  if (event.comment) discussion.prepend(event.comment);
  if (event.downloadCount != null) {
    currentNote.downloadCount = Math.max(currentNote.downloadCount || 0, event.downloadCount);
    qs("#detailDownloads").textContent = String(currentNote.downloadCount);
  }
  if (actions.liked) {
    for (const action of Object.values(actions)) action.merge(event);
  } else {
    if (event.likeCount != null) qs("#detailLikes").textContent = String(currentNote.likeCount = event.likeCount);
    if (event.bookmarkCount != null) qs("#detailBookmarks").textContent = String(currentNote.bookmarkCount = event.bookmarkCount);
    if (activeUser) void refreshEngagementState();
  }
});

function updateCommentComposerState() {
  if (!activeUser) {
    commentText.placeholder = "Login to join the discussion around this note.";
  } else {
    commentText.placeholder = "Share context, corrections, or extra tips for this note.";
  }
}

async function loadNotePage() {
  if (!noteId) {
    throw new Error("No note ID was provided.");
  }

  const note = await fetchNoteById(noteId);

  if (!note) {
    throw new Error("This note could not be found.");
  }

  currentNote = note;
  updateNoteUI(note);
  void refreshEngagementState();
  void discussion.load();

  const related = await fetchRelatedNotes(note);
  renderNotesGrid(relatedNotesGrid, related, {
    emptyTitle: "No related notes yet",
    emptyText: "Browse the library for other notes in this semester."
  });
}

for (const [button,key] of [[likeButton,"liked"],[saveButton,"saved"]]) {
  button.addEventListener("click", () => {
    if (!activeUser) {
      location.href = "./login.html?redirect=" + encodeURIComponent("note.html?id=" + noteId);
      return;
    }
    revision++;
    actions[key]?.set();
    if (!navigator.onLine) showToast("Pending until you reconnect. Keep this page open.");
  });
}

openButton?.addEventListener("click", (event) => {
  if (getNoteFileLinks(currentNote || {}).openUrl) {
    return;
  }

  event.preventDefault();
  showToast("This note does not have an attached PDF yet.", "error");
});

downloadButton?.addEventListener("click", async (event) => {
  if (!getNoteFileLinks(currentNote || {}).downloadUrl) {
    event.preventDefault();
    showToast("This note does not have a downloadable PDF yet.", "error");
    return;
  }

  try {
    await recordNoteDownload(noteId);
  } catch (error) {
    showToast(error.message, "error");
  }
});

commentForm?.addEventListener("submit", async (event) => {
  event.preventDefault();

  if (!activeUser) {
    window.location.href = `./login.html?redirect=${encodeURIComponent(`note.html?id=${noteId}`)}`;
    return;
  }

  const text = commentText.value.trim();
  if (!text) return;
  const requestId = crypto.randomUUID();
  commentText.value = "";
  discussion.prepend({ id:requestId, pending:true, text, userName:activeUser.displayName,
    createdAt:new Date().toISOString() });
  try {
    const comment = await addCommentToNote(noteId, activeUser, text, requestId);
    if (comment.id !== requestId) discussion.discard(requestId);
    discussion.prepend(comment);
  } catch (error) {
    discussion.discard(requestId);
    if (!commentText.value) commentText.value = text;
    showToast(error.message, "error");
  }
});

commentsList?.addEventListener("click", async event => {
  const button = event.target.closest("[data-comment-action='delete']");
  if (!button || !activeUser || button.disabled) return;
  button.disabled = true;
  const row = button.closest("article");
  row.style.display = "none";
  try {
    await deleteCommentFromNote(noteId, button.dataset.commentId, activeUser.uid);
    discussion.remove(button.dataset.commentId);
  } catch (error) {
    row.style.removeProperty("display");
    button.disabled = false;
    showToast(error.message, "error");
  }
});

initShellPage({
  onAuthResolved: async (user) => {
    for (const key of Object.keys(actions)) {
      actions[key].dispose();
      delete actions[key];
    }
    activeUser = user;
    likeButton.disabled = saveButton.disabled = !!user;
    updateCommentComposerState();

    try {
      await loadNotePage();
    } catch (error) {
      const safeErrorMessage = escapeHtml(error?.message || String(error || "An unexpected error occurred."));
      showToast(error?.message || "An unexpected error occurred.", "error");
      qs(".note-page").innerHTML = `
        <div class="empty-state glass panel" data-refract>
          <h3>Unable to load this note</h3>
          <p>${safeErrorMessage}</p>
        </div>
      `;
    }
  }
});
