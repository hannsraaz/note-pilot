import { driveId, driveMetadata } from "./modules/drive-link.js";
import { initShellPage, showToast } from "./modules/app.js";
import { getBranch } from "./modules/constants.js";
import { createNoteRecord, renderBranchFields } from "./modules/notes.js";
import { deletePdfFromStorage, uploadPdfToStorage } from "./modules/storage.js";
import { populateCommonSelects } from "./modules/ui.js";
import { parseTags, qs, summarizeFileSize } from "./modules/utils.js";

const form = qs("#uploadForm");
const fileInput = qs("#pdfFile");
const dropzone = qs("#dropzone");
const fileNameLabel = qs("#selectedFileName");
const titleInput = form.elements.title;
const submitButton = form.querySelector('button[type="submit"]');
const bulkFiles = qs("#bulkFiles");
const pdfList = qs("#pdfList");
const progressBar = qs("#uploadProgressBar");
const progressText = qs("#uploadProgressText");
const storageStatusTitle = qs("#storageStatusTitle");
const storageStatusText = qs("#storageStatusText");

let activeUser = null;
let files = [];
let completed = 0;
let uploading = false;

function setStorageStatus(title, text) {
  qs("#uploadStatus").hidden = false;
  storageStatusTitle.textContent = title;
  storageStatusText.textContent = text;
}

function updateProgress(value) {
  progressBar.style.width = `${Math.max(0, Math.min(100, value))}%`;
  submitButton.style.setProperty("--published", progressBar.style.width);
  if (uploading && files.length === 1) submitButton.textContent = value < 92 ? `Uploading · ${value}%` : "Publishing…";
  progressText.textContent = `${value}% complete`;
}

function updatePreview() {
  const fields = form.elements;
  qs("#previewTitle").textContent = (files[0]?.title.value || fields.title.value).trim() || "Your note title";
  qs("#previewSubject").textContent = fields.subject.value.trim() || "Subject";
  qs("#previewSemester").textContent = fields.semester.value;
  qs("#previewCategory").textContent = fields.category.value;
}

form.addEventListener("input", updatePreview);

function renderQueue() {
  const bulk = files.length > 1;
  const first = files[0];
  titleInput.disabled = bulk;
  titleInput.parentElement.hidden = bulk;
  bulkFiles.hidden = !bulk;
  pdfList.replaceChildren();
  qs("#uploadStatus").hidden = true;
  qs("#singleSource").hidden = !first || bulk;
  qs("#singleName").textContent = first?.name || "";
  if (!bulk) {
    titleInput.value = first?.title.value || "";
    if (first) first.title = titleInput;
  } else {
    for (const item of files) {
      const row = qs("#pdfRow").content.firstElementChild.cloneNode(true);
      const title = row.querySelector("input");
      row.querySelector("span").textContent = item.name;
      title.value = item.title.value;
      item.title = title;
      item.status = row.querySelector('[role="status"]');
      row.querySelector("button").onclick = () => removeItem(item);
      pdfList.append(row);
    }
  }
  const count = files.filter(item => item.file).length;
  fileNameLabel.textContent = count ? `${count} PDF${count === 1 ? "" : "s"} selected` : "Drop PDFs here";
  qs("#chooseFile").textContent = count ? "Add more files" : "Choose files";
  qs("#previewSize").textContent = first?.file ? "PDF · " + summarizeFileSize(first.file.size) : first ? "Google Drive" : "PDF";
  qs(".preview h2").textContent = bulk ? "First note preview" : "Library preview";
  submitButton.textContent = bulk ? `Publish ${files.length} notes` : "Publish notes";
  updateProgress(0);
  updatePreview();
}

function removeItem(item) {
  if (uploading || completed) return;
  files = files.filter(entry => entry !== item);
  renderQueue();
}

function appendItems(items) {
  if (uploading || completed) return;
  const keys = new Set(files.map(item => item.key));
  for (const item of items) {
    if (keys.has(item.key)) {
      showToast("That PDF or link is already in the list.", "error");
      return;
    }
    keys.add(item.key);
  }
  if (!files.length && titleInput.value.trim()) items[0].title.value = titleInput.value;
  files.push(...items);
  renderQueue();
}

function selectFiles(selection) {
  if (uploading || !selection?.length) return;
  const selected = Array.from(selection);
  if (selected.some(file => file.type !== "application/pdf" || !file.size || file.size > 25 * 1024 * 1024)) {
    showToast("Choose nonempty PDFs up to 25 MB each.", "error");
    return;
  }
  appendItems(selected.map(file => ({
    file, name: file.name, key: `file:${file.name}:${file.size}:${file.lastModified}`,
    title: { value: file.name.replace(/\.pdf$/i, "").trim() }
  })));
}

const driveLinks = qs("#driveLinks");
function addLinks() {
  const links = driveLinks.value.trim().split(/\r?\n/).map(line => line.trim());
  const items = links.map(link => {
    const id = driveId(link);
    return id && { id, key: "drive:" + id, name: "Drive · " + id, title: { value: "" } };
  });
  const invalid = items.findIndex(item => !item);
  if (invalid !== -1) {
    driveLinks.focus();
    showToast(`Enter a Google Drive file link on line ${invalid + 1}.`, "error");
    return;
  }
  const before = files.length;
  appendItems(items);
  if (files.length > before) {
    driveLinks.value = "";
    files[before].title.focus();
  }
}
qs("#addLinks").onclick = addLinks;
qs("#removeSingle").onclick = () => removeItem(files[0]);

function wireDropzone() {
  dropzone.addEventListener("click", () => fileInput.click());
  ["dragenter", "dragover"].forEach((eventName) => {
    dropzone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropzone.classList.add("is-dragover");
    });
  });

  ["dragleave", "drop"].forEach((eventName) => {
    dropzone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropzone.classList.remove("is-dragover");
    });
  });

  dropzone.addEventListener("drop", (event) => {
    selectFiles(event.dataTransfer?.files);
  });
}

fileInput?.addEventListener("change", () => {
  selectFiles(fileInput.files);
  fileInput.value = "";
});

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (uploading || submitButton.disabled) return;

  if (!activeUser) {
    showToast("Sign in before uploading notes.", "error");
    return;
  }

  if (driveLinks.value.trim()) {
    addLinks();
    return;
  }
  if (!files.length) {
    dropzone.focus();
    showToast("Choose a PDF or add a Drive link.", "error");
    return;
  }

  const formData = new FormData(form);
  const branches = formData.getAll("branches");
  if (!branches.length) {
    form.querySelector('[name="branches"]').focus();
    showToast("Select at least one branch.", "error");
    return;
  }
  const details = {
    branches,
    subject: String(formData.get("subject") || ""),
    semester: String(formData.get("semester") || ""),
    category: String(formData.get("category") || ""),
    description: String(formData.get("description") || ""),
    tags: parseTags(String(formData.get("tags") || ""))
  };
  const locked = form.querySelectorAll(".details, #dropzone, #pdfFile, #driveSource");
  uploading = true;
  locked.forEach(element => { element.inert = true; });
  submitButton.setAttribute("aria-busy", "true");
  try {
    while (completed < files.length) {
      const item = files[completed];
      const position = `${completed + 1} of ${files.length}`;
      const title = item.title.value.trim();
      setStorageStatus(`Publishing ${position}`, title);
      submitButton.textContent = `Publishing ${position}…`;
      if (item.status) item.status.textContent = "Publishing…";
      if (item.id) {
        item.uploadMeta = driveMetadata(item.id, title);
      } else if (!item.uploadMeta) {
        item.uploadMeta = await uploadPdfToStorage(item.file, activeUser, {
          onProgress: value => updateProgress(Math.floor((completed * 100 + value * .9) / files.length))
        });
      }
      if (files.length === 1) updateProgress(92);
      const id = await createNoteRecord({ ...details, title }, item.uploadMeta, activeUser);
      completed++;
      item.title.disabled = true;
      updateProgress(Math.floor(completed * 100 / files.length));
      if (files.length === 1) {
        window.location.href = `./note.html?id=${encodeURIComponent(id)}`;
        return;
      }
      const link = document.createElement("a");
      link.href = `./note.html?id=${encodeURIComponent(id)}`;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = "View note";
      item.status.replaceChildren(link);
    }
    submitButton.disabled = true;
    submitButton.textContent = "All notes published";
    setStorageStatus("Published", `${completed} notes added to the library.`);
    qs("#newBatch").hidden = false;
  } catch (error) {
    const item = files[completed];
    if (item.status) item.status.textContent = "Paused";
    if (files.length === 1 && item.file && item.uploadMeta?.storagePath) {
      const warning = await deletePdfFromStorage(item.uploadMeta.storagePath);
      if (warning) showToast(warning, "error");
      item.uploadMeta = null;
    }
    const message = error.message + (item.uploadMeta ? " Check your dashboard before retrying to avoid duplicates." : "");
    setStorageStatus(`Paused at ${completed + 1} of ${files.length}`, message);
    submitButton.textContent = "Retry and continue";
    showToast(message, "error");
  } finally {
    uploading = false;
    locked.forEach(element => { element.inert = false; });
    submitButton.removeAttribute("aria-busy");
    if (completed) {
      dropzone.disabled = true;
      dropzone.hidden = true;
      qs("#driveSource").hidden = true;
      pdfList.querySelectorAll("button").forEach(button => { button.hidden = true; });
    }
  }
});

initShellPage({
  requireAuth: true,
  onAuthResolved: async (user) => {
    if (!user) {
      return;
    }

    activeUser = user;
    populateCommonSelects();
    renderBranchFields(form, [getBranch()]);
    wireDropzone();
    updatePreview();
  }
});
