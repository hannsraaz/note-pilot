import { initShellPage, setLoading, showToast } from "./modules/app.js";
import { createNoteRecord } from "./modules/notes.js";
import { deletePdfFromStorage, uploadPdfToStorage } from "./modules/storage.js";
import { populateCommonSelects } from "./modules/ui.js";
import { parseTags, qs, summarizeFileSize } from "./modules/utils.js";

const form = qs("#uploadForm");
const fileInput = qs("#pdfFile");
const dropzone = qs("#dropzone");
const fileNameLabel = qs("#selectedFileName");
const progressBar = qs("#uploadProgressBar");
const progressText = qs("#uploadProgressText");
const storageStatusTitle = qs("#storageStatusTitle");
const storageStatusText = qs("#storageStatusText");

let activeUser = null;
let selectedFile = null;

function setStorageStatus(title, text) {
  qs("#uploadStatus").hidden = false;
  storageStatusTitle.textContent = title;
  storageStatusText.textContent = text;
}

function updateProgress(value) {
  progressBar.style.width = `${Math.max(0, Math.min(100, value))}%`;
  progressText.textContent = `${value}% complete`;
}

function updatePreview() {
  const fields = form.elements;
  qs("#previewTitle").textContent = fields.title.value.trim() || "Your note title";
  qs("#previewSubject").textContent = fields.subject.value.trim() || "Subject";
  qs("#previewSemester").textContent = fields.semester.value;
  qs("#previewCategory").textContent = fields.category.value;
}

form.addEventListener("input", updatePreview);

function setSelectedFile(file) {
  qs("#uploadStatus").hidden = true;
  if (file && (file.type !== "application/pdf" || file.size > 25 * 1024 * 1024)) {
    showToast("Choose a PDF up to 25 MB.", "error");
    fileInput.value = "";
    file = null;
  }
  selectedFile = file;
  fileNameLabel.textContent = file ? file.name : "Drop a PDF here";
  qs("#chooseFile").textContent = file ? "Change file" : "Choose a file";
  qs("#previewSize").textContent = file ? "PDF · " + summarizeFileSize(file.size) : "PDF";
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
    const file = event.dataTransfer?.files?.[0];

    if (file) {
      fileInput.files = event.dataTransfer.files;
      setSelectedFile(file);
    }
  });
}

fileInput?.addEventListener("change", () => {
  setSelectedFile(fileInput.files?.[0] || null);
});

form?.addEventListener("submit", async (event) => {
  event.preventDefault();

  if (!activeUser) {
    showToast("Sign in before uploading notes.", "error");
    return;
  }

  if (!selectedFile) {
    dropzone.focus();
    showToast("Choose a PDF file before uploading.", "error");
    return;
  }

  const formData = new FormData(form);
  let uploadMeta = null;

  try {
    setLoading(true, "Uploading PDF to Google Drive...");
    setStorageStatus("Uploading PDF", "Keep this page open while your file uploads.");
    updateProgress(4);

    uploadMeta = await uploadPdfToStorage(selectedFile, activeUser, {
      onProgress: (value) => updateProgress(Math.max(value, 8))
    });

    updateProgress(92);
    setStorageStatus("Publishing notes", "Adding your PDF to the library.");

    const noteId = await createNoteRecord(
      {
        title: String(formData.get("title") || ""),
        subject: String(formData.get("subject") || ""),
        semester: String(formData.get("semester") || ""),
        category: String(formData.get("category") || ""),
        description: String(formData.get("description") || ""),
        tags: parseTags(String(formData.get("tags") || ""))
      },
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
    setLoading(false);
  }
});

initShellPage("upload", {
  requireAuth: true,
  onAuthResolved: async (user) => {
    if (!user) {
      return;
    }

    activeUser = user;
    populateCommonSelects();
    wireDropzone();
    updatePreview();
  }
});
