/**
 * Cloudflare Durable Object for storing uploaded PDF files (SQLite-backed).
 * One Durable Object instance per PDF file (`idFromName(fileId)`).
 * Files are split into 512 KiB chunks to stay well under SQLite row limits.
 */

export const MAX_PDF_BYTES = 25 * 1024 * 1024; // 25 MiB
const CHUNK_SIZE = 512 * 1024; // 512 KiB

export function isPdfHeader(bytes) {
  return (
    bytes &&
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d    // -
  );
}

export function sanitizeFileName(name) {
  const cleaned = String(name || "note.pdf")
    .replace(/[\r\n"\\/]+/g, "_")
    .replace(/[^\x20-\x7E]/g, "_")
    .trim();
  const base = cleaned || "note.pdf";
  return base.toLowerCase().endsWith(".pdf") ? base : `${base}.pdf`;
}

export class PdfStore {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.state.blockConcurrencyWhile(async () => {
      this.state.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS meta (
          id TEXT PRIMARY KEY,
          file_name TEXT NOT NULL,
          file_size INTEGER NOT NULL,
          uploader_id TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS chunks (
          idx INTEGER PRIMARY KEY,
          data BLOB NOT NULL
        );
      `);
    });
  }

  async fetch(request) {
    const url = new URL(request.url);
    const method = request.method;

    if (method === "PUT" && url.pathname === "/store") {
      const fileId = request.headers.get("X-File-Id") || "";
      const uploaderId = request.headers.get("X-Uploader-Id") || "";
      const fileName = sanitizeFileName(request.headers.get("X-File-Name") || "note.pdf");
      const bytes = new Uint8Array(await request.arrayBuffer());

      if (!fileId || !uploaderId) {
        return Response.json({ error: "Missing file metadata." }, { status: 400 });
      }
      if (bytes.byteLength === 0) {
        return Response.json({ error: "PDF file is empty." }, { status: 400 });
      }
      if (bytes.byteLength > MAX_PDF_BYTES) {
        return Response.json({ error: "File size exceeds the 25 MB limit." }, { status: 413 });
      }
      if (!isPdfHeader(bytes)) {
        return Response.json({ error: "Only valid PDF files are supported." }, { status: 400 });
      }

      const createdAt = new Date().toISOString();
      const sql = this.state.storage.sql;
      sql.exec("DELETE FROM chunks");
      sql.exec("DELETE FROM meta");

      let idx = 0;
      for (let offset = 0; offset < bytes.byteLength; offset += CHUNK_SIZE) {
        const slice = bytes.subarray(offset, Math.min(offset + CHUNK_SIZE, bytes.byteLength));
        sql.exec("INSERT INTO chunks (idx, data) VALUES (?, ?)", idx++, slice);
      }

      sql.exec(
        "INSERT INTO meta (id, file_name, file_size, uploader_id, created_at) VALUES (?, ?, ?, ?, ?)",
        fileId,
        fileName,
        bytes.byteLength,
        uploaderId,
        createdAt
      );

      return Response.json({ id: fileId, fileName, fileSize: bytes.byteLength, createdAt }, { status: 201 });
    }

    if (method === "GET" && url.pathname === "/file") {
      const sql = this.state.storage.sql;
      const metaRows = sql.exec("SELECT file_name, file_size, uploader_id, created_at FROM meta LIMIT 1").toArray();
      if (!metaRows.length) {
        return Response.json({ error: "File not found." }, { status: 404 });
      }
      const meta = metaRows[0];
      const stream = new ReadableStream({
        start(controller) {
          const cursor = sql.exec("SELECT data FROM chunks ORDER BY idx ASC");
          for (const row of cursor) {
            controller.enqueue(row.data instanceof Uint8Array ? row.data : new Uint8Array(row.data));
          }
          controller.close();
        }
      });

      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Length": String(meta.file_size),
          "Content-Disposition": `inline; filename="${sanitizeFileName(meta.file_name)}"`,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store"
        }
      });
    }

    if (method === "DELETE" && url.pathname === "/file") {
      const sql = this.state.storage.sql;
      const uploaderId = request.headers.get("X-Uploader-Id") || "";
      const metaRows = sql.exec("SELECT uploader_id FROM meta LIMIT 1").toArray();
      if (!metaRows.length) {
        return Response.json({ deleted: false }, { status: 404 });
      }
      if (metaRows[0].uploader_id !== uploaderId) {
        return Response.json({ error: "You can only delete files you uploaded." }, { status: 403 });
      }
      await this.state.storage.deleteAll();
      return Response.json({ deleted: true }, { status: 200 });
    }

    return Response.json({ error: "Not found." }, { status: 404 });
  }
}
