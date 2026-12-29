// Reference existing public PDFs without granting NotePilot ownership.
export function driveId(value) {
  try {
    const url = new URL(value);
    if (url.origin !== "https://drive.google.com" || url.username || url.password) return null;
    const match = url.pathname.match(/^\/file\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{10,150})(?:\/(?:view|preview|edit))?\/?$/);
    if (match) return match[1];
    const id = url.searchParams.get("id");
    return ["/open", "/uc"].includes(url.pathname) && /^[A-Za-z0-9_-]{10,150}$/.test(id || "") ? id : null;
  } catch {
    return null;
  }
}

export function driveMetadata(id, title) {
  const base = "https://drive.google.com/file/d/" + id;
  return {
    storageProvider: "google-drive-link", storagePath: id,
    fileName: title + ".pdf", fileSize: 0,
    fileUrl: base + "/view", previewUrl: base + "/preview",
    downloadUrl: "https://drive.google.com/uc?export=download&id=" + id
  };
}
