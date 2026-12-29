import { config, loadRemoteConfig } from "./config.js";
import { deleteNoteRecord } from "./notes.js";

let googleAccessToken = null;

export function getGoogleDriveToken() {
  const expires = Number(sessionStorage.getItem("google_drive_token_expires") || 0);
  const client = sessionStorage.getItem("google_drive_token_client");
  if (client !== config.googleDrive.clientId || expires <= Date.now()) {
    setGoogleDriveToken(null);
    return null;
  }
  googleAccessToken = sessionStorage.getItem("google_drive_access_token") || null;
  return googleAccessToken;
}

export function setGoogleDriveToken(token, expiresIn = 3600) {
  googleAccessToken = token;
  if (token) {
    sessionStorage.setItem("google_drive_access_token", token);
    sessionStorage.setItem("google_drive_token_client", config.googleDrive.clientId);
    sessionStorage.setItem("google_drive_token_expires", String(Date.now() + Math.max(0, Number(expiresIn) - 60) * 1000));
  } else {
    sessionStorage.removeItem("google_drive_access_token");
    sessionStorage.removeItem("google_drive_token_client");
    sessionStorage.removeItem("google_drive_token_expires");
  }
}

function loadGsiScript() {
  return new Promise((resolve, reject) => {
    if (typeof google !== "undefined" && google.accounts && google.accounts.oauth2) {
      resolve();
      return;
    }

    const existing = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("Failed to load Google Identity Services.")));
      return;
    }

    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (typeof google !== "undefined" && google.accounts && google.accounts.oauth2) {
        resolve();
      } else {
        reject(new Error("Google Identity Services script failed to initialize."));
      }
    };
    script.onerror = () => {
      reject(new Error("Failed to load Google Identity Services script."));
    };
    document.head.appendChild(script);
  });
}

export async function authenticateGoogleDrive() {
  await loadRemoteConfig();

  const cachedToken = getGoogleDriveToken();
  if (cachedToken) {
    return cachedToken;
  }

  await loadGsiScript();

  if (!config.googleDrive.clientId) {
    throw new Error("Google Drive Client ID is not configured. Configure it in Cloudflare Worker secrets or js/env.js.");
  }

  return new Promise((resolve, reject) => {
    try {
      const client = google.accounts.oauth2.initTokenClient({
        client_id: config.googleDrive.clientId,
        scope: "https://www.googleapis.com/auth/drive.file",
        error_callback: (error) => reject(new Error(error.type === "popup_closed" ? "Google Drive authorization was cancelled." : "Unable to open Google Drive authorization. Allow popups and try again.")),
        callback: (response) => {
          if (response.error) {
            reject(new Error(`Google Authentication failed: ${response.error_description || response.error}`));
            return;
          }
          if (response.access_token) {
            setGoogleDriveToken(response.access_token, response.expires_in);
            resolve(response.access_token);
          } else {
            reject(new Error("No access token returned from Google."));
          }
        }
      });
      client.requestAccessToken({ prompt: "consent" });
    } catch (error) {
      reject(error);
    }
  });
}

export async function uploadPdfToStorage(file, user, { onProgress } = {}) {
  if (!user?.uid) {
    throw new Error("Sign in before uploading notes.");
  }

  if (!file) {
    throw new Error("Select a PDF file before uploading.");
  }

  if (file.type !== "application/pdf") {
    throw new Error("Only PDF files are supported.");
  }

  if (file.size > 25 * 1024 * 1024) {
    throw new Error("File size exceeds the 25 MB limit.");
  }

  // 1. Authenticate with Google Drive
  const token = await authenticateGoogleDrive();

  // 2. Perform multipart upload using XMLHttpRequest to support progress tracking
  const fileId = await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart");
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);

    const boundary = "notepilot_drive_upload_boundary";
    xhr.setRequestHeader("Content-Type", `multipart/related; boundary=${boundary}`);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && typeof onProgress === "function") {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const response = JSON.parse(xhr.responseText);
          resolve(response.id);
        } catch {
          reject(new Error("Invalid response received from Google Drive API."));
        }
      } else {
        if (xhr.status === 401) {
          // Token expired or invalid, reset it
          setGoogleDriveToken(null);
          reject(new Error("Google Drive session expired. Please try uploading again to re-authenticate."));
        } else {
          reject(new Error(`Google Drive Upload failed (Status ${xhr.status}): ${xhr.statusText || xhr.responseText}`));
        }
      }
    };

    xhr.onerror = () => {
      reject(new Error("A network error occurred while uploading to Google Drive. Check your connection."));
    };

    const metadata = {
      name: file.name,
      description: "Uploaded via NotePilot sharing platform",
      mimeType: "application/pdf"
    };

    const reader = new FileReader();
    reader.onload = (e) => {
      const arrayBuffer = e.target.result;
      const metadataPart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`;
      const mediaPartHeader = `--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`;
      const mediaPartFooter = `\r\n--${boundary}--`;

      const ui8Metadata = new TextEncoder().encode(metadataPart);
      const ui8MediaHeader = new TextEncoder().encode(mediaPartHeader);
      const ui8MediaFooter = new TextEncoder().encode(mediaPartFooter);

      const blob = new Blob([
        ui8Metadata,
        ui8MediaHeader,
        new Uint8Array(arrayBuffer),
        ui8MediaFooter
      ], { type: "multipart/related" });

      xhr.send(blob);
    };

    reader.onerror = () => reject(new Error("Failed to read the selected PDF file."));
    reader.readAsArrayBuffer(file);
  });

  // 3. Update permissions so anyone with the link can view it
  try {
    const permissionResponse = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}/permissions`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        role: "reader",
        type: "anyone"
      })
    });

    if (!permissionResponse.ok) {
      const errText = await permissionResponse.text();
      throw new Error("The PDF was uploaded to your Drive, but could not be shared. Check your Drive sharing permissions before trying again.");
    }
  } catch (err) {
    throw err;
  }

  // 4. Return links for NotePilot (supporting Drive file fallbacks)
  const fileUrl = `https://drive.google.com/file/d/${fileId}/view?usp=drivesdk`;
  const downloadUrl = `https://drive.google.com/uc?export=download&id=${fileId}`;
  const previewUrl = `https://drive.google.com/file/d/${fileId}/preview`;

  return {
    storageProvider: "google-drive",
    storagePath: fileId,
    fileName: file.name,
    fileSize: file.size,
    fileUrl,
    downloadUrl,
    previewUrl
  };
}

// A rejected note deletion must never reach the permanent Drive operation.
export async function deletePublishedNote(note, userId) {
  await deleteNoteRecord(note.id, userId);
  if (note.storageProvider === "google-drive-link") return null;
  return deletePdfFromStorage(note.storagePath, note.storageProvider);
}

export async function deletePdfFromStorage(storagePath, provider = "google-drive") {
  if (!storagePath || provider !== "google-drive") {
    return "The attached PDF could not be removed automatically.";
  }
  try {
    const token = getGoogleDriveToken();
    if (!token) {
      return "Drive access was unavailable. The PDF may still be shared.";
    }

    const response = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(storagePath)}`, {
      method: "DELETE",
      headers: { "Authorization": `Bearer ${token}` }
    });
    if (response.ok) return null;
    if (response.status === 404) return "Drive could not find the PDF or verify access to it.";
    return `Drive could not remove the PDF (HTTP ${response.status}). It may still be shared.`;
  } catch {
    return "Could not confirm PDF removal. It may still be shared.";
  }
}
