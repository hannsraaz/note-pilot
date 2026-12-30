import { currentCounts } from "./live.js";
import { CATEGORIES, SEMESTERS } from "./constants.js";
import {
  escapeHtml,
  formatDate,
  formatNumber,
  getInitials,
  getNoteFileLinks,
  summarizeFileSize,
  truncate
} from "./utils.js";

let toastRoot;
let loadingOverlay;

function ensureUiScaffold() {
  if (!toastRoot) {
    toastRoot = document.createElement("div");
    toastRoot.className = "toast-stack";
    document.body.append(toastRoot);
  }

  if (!loadingOverlay) {
    loadingOverlay = document.createElement("div");
    loadingOverlay.className = "loading-overlay";
    loadingOverlay.innerHTML = `
      <div class="loading-card glass panel" data-refract>
        <div class="spinner"></div>
        <h3>Working on it</h3>
        <p id="loadingMessage">Please wait a moment.</p>
      </div>
    `;
    document.body.append(loadingOverlay);
  }
}

export function showToast(message, type = "info") {
  ensureUiScaffold();
  const toast = document.createElement("article");
  toast.className = `toast glass panel ${type === "success" ? "is-success" : ""} ${type === "error" ? "is-error" : ""}`.trim();
  toast.dataset.refract = "";
  toast.textContent = message;
  toastRoot.append(toast);

  window.setTimeout(() => {
    toast.remove();
  }, 4200);
}

export function setLoading(isVisible, message = "Please wait a moment.") {
  ensureUiScaffold();
  loadingOverlay.classList.toggle("is-visible", isVisible);
  const label = loadingOverlay.querySelector("#loadingMessage");

  if (label) {
    label.textContent = message;
  }
}

export function paintAvatar(element, { name, photoURL }) {
  if (!element) {
    return;
  }

  element.textContent = "";
  element.style.backgroundImage = "";
  element.style.backgroundSize = "";
  element.style.backgroundPosition = "";

  if (photoURL) {
    element.style.backgroundImage = `url('${photoURL}')`;
    element.style.backgroundSize = "cover";
    element.style.backgroundPosition = "center";
    return;
  }

  element.textContent = getInitials(name);
}

export function populateSelect(selectElement, values, options = {}) {
  if (!selectElement) {
    return;
  }

  const placeholder = options.includeAll ? `<option value="all">${options.includeAll}</option>` : "";
  selectElement.innerHTML = `${placeholder}${values
    .map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`)
    .join("")}`;
}

export function renderSkeletons(container, count = 3) {
  if (!container) {
    return;
  }

  container.innerHTML = `
    <div class="skeleton-grid">
      ${Array.from({ length: count }, () => `<div class="skeleton-card"></div>`).join("")}
    </div>
  `;
}

function actionsMarkup(actions = []) {
  if (!actions.length) {
    return `<div class="hero-actions"><a class="button button-primary" href="#">Open</a></div>`;
  }

  return `
    <div class="hero-actions">
      ${actions.map((action) => {
        if (action.href) {
          return `<a class="button ${action.variant || "button-secondary"}" href="${escapeHtml(action.href)}" ${action.external ? 'target="_blank" rel="noopener noreferrer"' : ""}>${escapeHtml(action.label)}</a>`;
        }

        return `<button class="button ${action.variant || "button-secondary"}" type="button" data-note-action="${escapeHtml(action.action)}" data-note-id="${escapeHtml(action.noteId || "")}">${escapeHtml(action.label)}</button>`;
      }).join("")}
    </div>
  `;
}

export function renderNoteCard(note, options = {}) {
  note = currentCounts({...note});
  const tags = (note.tags || []).slice(0, 3);
  const fileLinks = getNoteFileLinks(note);
  const actions = typeof options.actionsBuilder === "function"
    ? options.actionsBuilder(note)
    : [
        { label: "Note details", href: `./note.html?id=${note.id}`, variant: "button-secondary" },
        ...(fileLinks.openUrl ? [{ label: "Open PDF", href: fileLinks.openUrl, variant: "button-ghost", external: true }] : [])
      ];

  const avatarStyle = note.uploaderPhotoURL
    ? `style="background-image: url('${escapeHtml(note.uploaderPhotoURL)}'); background-size: cover; background-position: center;"`
    : "";
  const avatarContent = note.uploaderPhotoURL
    ? ""
    : escapeHtml(getInitials(note.uploaderName || "Student"));

  return `
    <article data-live-id="${escapeHtml(note.id)}" class="card note-card glass panel" data-refract>
      <div class="note-card-top">
        ${note.category ? `<span class="badge-soft">${escapeHtml(note.category)}</span>` : ""}
        ${note.semester ? `<span class="tag-chip">${escapeHtml(note.semester)}</span>` : ""}
      </div>
      <div>
        <h3>${escapeHtml(note.title || "Untitled note")}</h3>
        <p>${escapeHtml(truncate(note.description || "No description added yet.", 142))}</p>
      </div>
      <div class="note-meta">
        <span>${escapeHtml(note.subject || "Subject")}</span>
        <span>${summarizeFileSize(note.fileSize)}</span>
        <span>${formatDate(note.createdAt)}</span>
      </div>
      ${tags.length ? `<div class="meta-tags">
        ${tags.map((tag) => `<span>#${escapeHtml(tag)}</span>`).join("")}
      </div>` : ""}
      <div class="note-footer">
        <div class="note-author">
          <div class="profile-avatar" ${avatarStyle}>${avatarContent}</div>
          <div class="note-author-copy">
            <strong>${escapeHtml(note.uploaderName || "Student")}</strong>
            <span>Campus uploader</span>
          </div>
        </div>
        <div class="note-stats">
          <span data-likes>${formatNumber(note.likeCount)} likes</span>
          <span data-downloads>${formatNumber(note.downloadCount)} downloads</span>
        </div>
      </div>
      ${actionsMarkup(actions)}
    </article>
  `;
}

export function renderNotesGrid(container, notes, options = {}) {
  if (!container) {
    return;
  }

  if (!notes.length) {
    container.innerHTML = `
      <div class="empty-state glass panel" data-refract>
        <h3>${escapeHtml(options.emptyTitle || "No notes found")}</h3>
        <p>${escapeHtml(options.emptyText || "Try another search or upload the first note for this space.")}</p>
      </div>
    `;
    return;
  }

  container.innerHTML = notes.map((note) => renderNoteCard(note, options)).join("");
}

export function renderComments(container, comments, currentUserId) {
  if (!container) {
    return;
  }

  if (!comments.length) {
    container.innerHTML = `
      <div class="empty-state compact glass panel" data-refract>
        <h3>No comments yet</h3>
        <p>Be the first person to add context or study tips for this note.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = comments
    .map((comment) => `
      <article class="card comment-item glass panel" data-refract>
        <div class="comment-item-header">
          <div class="comment-author">
            <div class="profile-avatar">${escapeHtml(getInitials(comment.userName || "Student"))}</div>
            <div>
              <strong>${escapeHtml(comment.userName || "Student")}</strong>
              <p class="muted-copy">${formatDate(comment.createdAt)}</p>
            </div>
          </div>
          ${comment.pending ? "Sending…" : comment.userId === currentUserId ? `<button class="button button-ghost" type="button" data-comment-action="delete" data-comment-id="${escapeHtml(comment.id)}">Hold to delete</button>` : ""}
        </div>
        <div class="comment-item-body">${escapeHtml(comment.text || "")}</div>
      </article>
    `)
    .join("");
}

export function populateCommonSelects() {
  populateSelect(document.getElementById("semesterFilter"), SEMESTERS, { includeAll: "All Semesters" });
  populateSelect(document.getElementById("categoryFilter"), CATEGORIES, { includeAll: "All Categories" });
  populateSelect(document.getElementById("uploadSemester"), SEMESTERS);
  populateSelect(document.getElementById("uploadCategory"), CATEGORIES);
  populateSelect(document.getElementById("editSemester"), SEMESTERS);
  populateSelect(document.getElementById("editCategory"), CATEGORIES);
}
