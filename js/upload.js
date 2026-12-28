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

function selectFiles(selection) {
  if (uploading || !selection?.length) return;
  const selected = Array.from(selection);
  const invalid = selected.find(file => file.type !== "application/pdf" || file.size > 25 * 1024 * 1024);
  if (invalid) {
    setStorageStatus("Selection unchanged", `${invalid.name} must be a PDF up to 25 MB. Choose the files again.`);
    showToast("Choose only PDFs up to 25 MB each.", "error");
    return;
  }

  completed = 0;
  updateProgress(0);
  const bulk = selected.length > 1;
  bulkFiles.hidden = !bulk;
  titleInput.disabled = bulk;
  titleInput.parentElement.hidden = bulk;
  qs("#uploadStatus").hidden = true;
  submitButton.disabled = false;
  submitButton.textContent = bulk ? `Upload ${selected.length} notes` : "Publish notes";
  fileNameLabel.textContent = bulk ? selected.length + ' PDFs selected' : selected[0].name;
  qs("#chooseFile").textContent = bulk ? "Change files" : "Change file";
  qs("#previewSize").textContent = "PDF · " + summarizeFileSize(selected[0].size);
  qs(".preview h2").textContent = bulk ? "First note preview" : "Library preview";
  pdfList.replaceChildren();
  files = selected.map(file => {
    if (!bulk) return { file, title: titleInput };
    const row = qs("#pdfRow").content.firstElementChild.cloneNode(true);
    const title = row.querySelector("input");
    row.querySelector("span").textContent = `Title for ${file.name} · ${summarizeFileSize(file.size)}`;
    title.value = file.name.replace(/\.pdf$/i, "").trim();
    pdfList.append(row);
    return { file, title, status: row.querySelector('[role="status"]') };
  });
  updatePreview();
}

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

async function uploadBatch(details) {
  while (completed < files.length) {
    const item = files[completed];
    const position = `${completed + 1} of ${files.length}`;
    setStorageStatus(`Publishing ${position}`, item.file.name);
    submitButton.textContent = `Publishing ${position}…`;
    try {
      // Keep the Drive result on a failed metadata write so retry reuses the file.
      if (!item.uploadMeta) {
        item.status.textContent = "Uploading…";
        item.uploadMeta = await uploadPdfToStorage(item.file, activeUser, {
          onProgress: value => updateProgress(Math.floor((completed * 100 + value * 0.9) / files.length))
        });
      }
      item.status.textContent = "Saving…";
      const id = await createNoteRecord({ ...details, title: item.title.value.trim() }, item.uploadMeta, activeUser);
      const link = document.createElement("a");
      link.href = `./note.html?id=${encodeURIComponent(id)}`;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = "View note";
      item.status.replaceChildren(link);
      item.title.disabled = true;
      completed++;
      updateProgress(Math.floor(completed * 100 / files.length));
    } catch (error) {
      item.status.textContent = "Paused";
      const check = item.uploadMeta ? "Check your dashboard in another tab before retrying to avoid a duplicate note." :
        "Check Drive for a partial upload before retrying.";
      setStorageStatus(`Paused at ${position}`, `${item.file.name}: ${error.message} ${check}`);
      submitButton.textContent = "Retry and continue";
      showToast(`Upload paused at ${position}. ${check}`, "error");
      return;
    }
  }
  submitButton.disabled = true;
  submitButton.textContent = "All notes published";
  setStorageStatus("Upload complete", `${completed} notes published. Choose more PDFs to start another upload.`);
  showToast(`${completed} notes published.`, "success");
}

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (uploading || submitButton.disabled) return;

  if (!activeUser) {
    showToast("Sign in before uploading notes.", "error");
    return;
  }

  if (!files.length) {
    dropzone.focus();
    showToast("Choose a PDF file before uploading.", "error");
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
  let uploadMeta = null;

  uploading = true;
  // Keep the live status region available while preventing duplicate edits.
  const locked = form.querySelectorAll(".details, #dropzone, #pdfFile");
  locked.forEach(element => { element.inert = true; });
  submitButton.setAttribute("aria-busy", "true");
  try {
    if (files.length > 1) {
      await uploadBatch(details);
      return;
    }
    setStorageStatus("Uploading PDF", "Keep this page open while your file uploads.");
    updateProgress(4);

    uploadMeta = await uploadPdfToStorage(files[0].file, activeUser, {
      onProgress: (value) => updateProgress(Math.max(4, Math.round(value * .9)))
    });

    updateProgress(92);
    setStorageStatus("Publishing notes", "Adding your PDF to the library.");

    const noteId = await createNoteRecord(
      { ...details, title: String(formData.get("title") || "") },
      uploadMeta,
      activeUser
    );

    updateProgress(100);
    setStorageStatus("Upload complete", "Your note is live and ready to be opened from the library.");
    showToast("Note uploaded successfully.", "success");
    window.location.href = `./note.html?id=${noteId}`;
  } catch (error) {
    if (uploadMeta?.storagePath) {
      try {
        await deletePdfFromStorage(uploadMeta.storagePath);
      } catch (cleanupError) {
        showToast(cleanupError.message, "error");
      }
    }

    setStorageStatus("Upload failed", error.message);
    showToast(error.message, "error");
  } finally {
    uploading = false;
    locked.forEach(element => { element.inert = false; });
    submitButton.removeAttribute("aria-busy");
    if (files.length === 1) submitButton.textContent = "Publish notes";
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
