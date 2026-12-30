/**
 * NotePilot Cloudflare Worker Backend API
 * Securely proxies Firebase Auth, Firestore, and client configuration.
 * All API keys remain isolated in Cloudflare secrets and are never sent to the client.
 */

import { getCorsHeaders, handleOptions, jsonResponse } from "./cors.js";
import { PdfStore, MAX_PDF_BYTES, isPdfHeader, sanitizeFileName } from "./pdf-store.js";
import { checkRateLimit } from "./ratelimit.js";

import { pair, GooglePair } from "./pairing.js";
import { connect, publish } from "./live.js";
export { LiveNotes } from "./live.js";
export { PdfStore, GooglePair };
import {
  addComment,
  createNote,
  deleteComment,
  deleteNote,
  getCommentPage,
  getNoteById,
  getUserEngagement,
  getUserProfile,
  getSavedNotesPage,
  getUserSavedNotes,
  listComments,
  queryNotes,
  recordDownload,
  refreshIdToken,
  signInWithEmail,
  signInWithGoogle,
  signUpWithEmail,
  setEngagement,
  updateNote,
  verifyUserToken
} from "./firebase.js";

async function parseBody(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

function paginationOptions(params) {
  if (params.get("paginated") !== "true") return {};
  return {
    paginated: true,
    cursor: params.get("cursor"),
    limit: parseInt(params.get("limit") || "30", 10),
    summary: params.get("summary") === "true"
  };
}

function extractBearerToken(request) {
  const authHeader = request.headers.get("Authorization") || "";
  if (authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }
  return null;
}

export default {
  async fetch(request, env, ctx) {
    // 1. Handle CORS Preflight
    if (request.method === "OPTIONS") {
      return handleOptions(request, env);
    }

    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    // 2. Health and Public Config Routes (available even before secret keys are set)
    if (path === "/" || path === "/api/health") {
      return jsonResponse(
        {
          status: "ok",
          service: "NotePilot API Gateway",
          timestamp: new Date().toISOString()
        },
        200,
        request,
        env
      );
    }

    if (path === "/api/config" && method === "GET") {
      return jsonResponse(
        {
          appName: env.APP_NAME || "NotePilot",
          supportEmail: env.SUPPORT_EMAIL || "support@example.com",
          defaultTheme: env.DEFAULT_THEME || "dark",
          googleAuthClientId: env.GOOGLE_AUTH_CLIENT_ID || "",
          googleDriveClientId: env.GOOGLE_DRIVE_CLIENT_ID || ""
        },
        200,
        request,
        env,
        { "Cache-Control": "private, max-age=300, stale-while-revalidate=900" }
      );
    }

    // 3. Validate Firebase API Key presence for database and auth endpoints
    if (!env.FIREBASE_API_KEY && path.startsWith("/api/")) {
      return jsonResponse(
        {
          error: "Backend is missing FIREBASE_API_KEY secret. Run `wrangler secret put FIREBASE_API_KEY`."
        },
        500,
        request,
        env
      );
    }

    // 4. Apply Rate Limiting
    const isAuthRoute = path.startsWith("/api/auth");
    const rateLimit = checkRateLimit(request, isAuthRoute ? 15 : 120, 60000);
    if (!rateLimit.allowed) {
      return jsonResponse(
        {
          error: `Too many requests. Please wait ${rateLimit.resetInSeconds}s before trying again.`
        },
        429,
        request,
        env,
        { "Retry-After": String(rateLimit.resetInSeconds) }
      );
    }

    try {


      // ----------------------------------------------------
      if (method === "GET" && path === "/api/live") return connect(request, env);
      // Auth Routes
      // ----------------------------------------------------
      const pairing = path.match(/^\/api\/auth\/windows\/(start|challenge|approve|poll|cancel)$/);
      if (pairing && method === "POST") return await pair(request, env, pairing[1]);

      if (path === "/api/auth/register" && method === "POST") {
        const body = await parseBody(request);
        const email = String(body.email || "").trim();
        const password = String(body.password || "");
        const name = String(body.name || "").trim();

        if (!email || !password) {
          return jsonResponse({ error: "Email and password are required." }, 400, request, env);
        }
        if (password.length < 6) {
          return jsonResponse({ error: "Password must be at least 6 characters long." }, 400, request, env);
        }

        const authResult = await signUpWithEmail(email, password, name, env);
        return jsonResponse(authResult, 201, request, env);
      }

      if (path === "/api/auth/login" && method === "POST") {
        const body = await parseBody(request);
        const email = String(body.email || "").trim();
        const password = String(body.password || "");

        if (!email || !password) {
          return jsonResponse({ error: "Email and password are required." }, 400, request, env);
        }

        const authResult = await signInWithEmail(email, password, env);
        return jsonResponse(authResult, 200, request, env);
      }

      if (path === "/api/auth/google" && method === "POST") {
        const body = await parseBody(request);
        const idToken = body.accessToken || body.idToken;

        if (!idToken) {
          return jsonResponse({ error: "Google ID token is required." }, 400, request, env);
        }

        const origin = request.headers.get("Origin") || "http://localhost";
        const authResult = await signInWithGoogle(idToken, origin, env, body.accessToken ? "access_token" : undefined);
        return jsonResponse(authResult, 200, request, env);
      }

      if (path === "/api/auth/refresh" && method === "POST") {
        const body = await parseBody(request);
        const refreshToken = body.refreshToken;
        if (!refreshToken) {
          return jsonResponse({ error: "Refresh token is required." }, 400, request, env);
        }

        const result = await refreshIdToken(refreshToken, env);
        return jsonResponse(result, 200, request, env);
      }

      if (path === "/api/auth/me" && method === "GET") {
        const token = extractBearerToken(request);
        if (!token) {
          return jsonResponse({ user: null }, 200, request, env);
        }

        const user = await verifyUserToken(token, env);
        return jsonResponse(user ? { user } : { error: "Session expired. Please sign in again." }, user ? 200 : 401, request, env);
      }

      if (path === "/api/auth/logout" && method === "POST") {
        return jsonResponse({ success: true }, 200, request, env);
      }

      // ----------------------------------------------------
      // User Profile Routes
      // ----------------------------------------------------
      const userProfileMatch = path.match(/^\/api\/users\/([^/]+)$/);
      if (userProfileMatch && method === "GET") {
        const userId = userProfileMatch[1];
        const profile = await getUserProfile(userId, env, extractBearerToken(request));
        return jsonResponse(profile || {}, 200, request, env);
      }

      const userUploadsMatch = path.match(/^\/api\/users\/([^/]+)\/uploads$/);
      if (userUploadsMatch && method === "GET") {
        const userId = userUploadsMatch[1];
        const uploads = await queryNotes({ uploaderId: userId, ...paginationOptions(url.searchParams) }, env);
        return jsonResponse(uploads, 200, request, env);
      }

      const userSavedMatch = path.match(/^\/api\/users\/([^/]+)\/saved$/);
      if (userSavedMatch && method === "GET") {
        const userId = userSavedMatch[1];
        const token = extractBearerToken(request);
        const user = await verifyUserToken(token, env);

        if (!user || user.uid !== userId) {
          return jsonResponse({ error: "Unauthorized access to saved notes." }, 401, request, env);
        }

        const options = paginationOptions(url.searchParams);
        options.idsOnly = url.searchParams.get("idsOnly") === "true";
        const savedNotes = options.paginated
          ? await getSavedNotesPage(userId, env, token, options)
          : await getUserSavedNotes(userId, env, token);
        return jsonResponse(savedNotes, 200, request, env);
      }

      // ----------------------------------------------------
      // Native PDF File Storage Routes (Durable Objects)
      // ----------------------------------------------------
      if (path === "/api/files" && method === "POST") {
        const token = extractBearerToken(request);
        const user = await verifyUserToken(token, env);
        if (!user) {
          return jsonResponse({ error: "Sign in before uploading PDFs." }, 401, request, env);
        }
        if (!env.PDF_STORE) {
          return jsonResponse({ error: "File storage binding is not configured." }, 503, request, env);
        }

        // Keep publication on the server so a client disconnect between requests
        // cannot strand a PDF after the file transfer completes.
        let note;
        const encoded = request.headers.get("X-Note");
        if (encoded !== null) {
          try {
            if (encoded.length > 16384) throw new Error();
            const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
            note = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
            if (![note.title, note.subject, note.category].every(x => typeof x === "string" && x.trim()) ||
                !/^Semester [1-8]$/.test(note.semester) ||
                !Array.isArray(note.branches) || !note.branches.length ||
                !note.branches.every(b => ["IT","CSE","ME","ECE"].includes(b)) ||
                typeof note.description !== "string" || !Array.isArray(note.tags) ||
                !note.tags.every(t => typeof t === "string")) throw new Error();
          } catch {
            return jsonResponse({ error: "Check the note details and shorten long descriptions." }, 400, request, env);
          }
        }

        const contentLength = Number(request.headers.get("Content-Length") || 0);
        if (contentLength > MAX_PDF_BYTES) {
          return jsonResponse({ error: "File size exceeds the 25 MB limit." }, 413, request, env);
        }

        const bytes = new Uint8Array(await request.arrayBuffer());
        if (bytes.byteLength === 0) {
          return jsonResponse({ error: "Select a PDF file before uploading." }, 400, request, env);
        }
        if (bytes.byteLength > MAX_PDF_BYTES) {
          return jsonResponse({ error: "File size exceeds the 25 MB limit." }, 413, request, env);
        }
        if (!isPdfHeader(bytes)) {
          return jsonResponse({ error: "Only valid PDF files are supported." }, 400, request, env);
        }

        const fileId = `cf_${crypto.randomUUID().replace(/-/g, "")}`;
        const rawName = request.headers.get("X-File-Name") || "note.pdf";
        let decodedName = rawName;
        try { decodedName = decodeURIComponent(rawName.replace(/\+/g, " ")); } catch {}
        const fileName = sanitizeFileName(decodedName);

        const stub = env.PDF_STORE.get(env.PDF_STORE.idFromName(fileId));
        const storeRes = await stub.fetch("https://pdf-store.internal/store", {
          method: "PUT",
          headers: {
            "X-File-Id": fileId,
            "X-Uploader-Id": user.uid,
            "X-File-Name": fileName,
            "Content-Type": "application/pdf"
          },
          body: bytes
        });

        const stored = await storeRes.json();
        if (!storeRes.ok) {
          return jsonResponse(stored, storeRes.status, request, env);
        }

        const fileUrl = `${url.origin}/api/files/${fileId}`;
        const uploadMeta = {
          storageProvider: "cloudflare-do", storagePath: fileId, fileName,
          fileSize: bytes.byteLength, fileUrl, downloadUrl: fileUrl, previewUrl: fileUrl
        };
        if (!note) return jsonResponse(uploadMeta, 201, request, env);
        try {
          const created = await createNote(note, uploadMeta, user, env, token);
          publish(env, ctx, { type: "create", id: created.id, uploaderId: user.uid });
          return jsonResponse(created, 201, request, env);
        } catch (error) {
          const removed = await stub.fetch("https://pdf-store.internal/file", {
            method: "DELETE", headers: { "X-Uploader-Id": user.uid }
          });
          if (!removed.ok) console.error("PDF rollback failed", fileId);
          throw error;
        }
      }

      const fileMatch = path.match(/^\/api\/files\/([A-Za-z0-9_-]{8,80})$/);
      if (fileMatch) {
        const fileId = fileMatch[1];
        if (!env.PDF_STORE) {
          return jsonResponse({ error: "File storage binding is not configured." }, 503, request, env);
        }

        if (method === "GET") {
          const stub = env.PDF_STORE.get(env.PDF_STORE.idFromName(fileId));
          const fileRes = await stub.fetch("https://pdf-store.internal/file", { method: "GET" });
          const headers = new Headers(fileRes.headers);
          for (const [k, v] of Object.entries(getCorsHeaders(request, env))) {
            headers.set(k, v);
          }
          return new Response(fileRes.body, { status: fileRes.status, headers });
        }

        if (method === "DELETE") {
          const token = extractBearerToken(request);
          const user = await verifyUserToken(token, env);
          if (!user) {
            return jsonResponse({ error: "Unauthorized." }, 401, request, env);
          }
          const stub = env.PDF_STORE.get(env.PDF_STORE.idFromName(fileId));
          const delRes = await stub.fetch("https://pdf-store.internal/file", {
            method: "DELETE",
            headers: { "X-Uploader-Id": user.uid }
          });
          const data = await delRes.json();
          return jsonResponse(data, delRes.status, request, env);
        }
      }

      // ----------------------------------------------------
      // Notes Routes
      // ----------------------------------------------------
      if (path === "/api/notes" && method === "GET") {
        const filter = url.searchParams.get("filter") || "";
        const semester = url.searchParams.get("semester") || "";
        const category = url.searchParams.get("category") || "";
        const search = url.searchParams.get("search") || "";
        const requestedLimit = url.searchParams.get("limit");
        const limit = semester && semester !== "all" && requestedLimit === "all"
          ? Infinity
          : parseInt(requestedLimit || "30", 10);
        const uploaderId = url.searchParams.get("uploaderId") || "";

        const notes = await queryNotes({ filter, branch: url.searchParams.get("branch"), semester, category, search, limit, uploaderId,
          ...paginationOptions(url.searchParams) }, env);
        return jsonResponse(notes, 200, request, env);
      }

      if (path === "/api/notes" && method === "POST") {
        const token = extractBearerToken(request);
        const user = await verifyUserToken(token, env);
        if (!user) {
          return jsonResponse({ error: "Sign in before uploading notes." }, 401, request, env);
        }

        const body = await parseBody(request);
        if (!body.note || !body.uploadMeta) {
          return jsonResponse({ error: "Note metadata and upload metadata are required." }, 400, request, env);
        }

        const created = await createNote(body.note, body.uploadMeta, user, env, token);
        publish(env, ctx, { type:"create", id:created.id, uploaderId:user.uid });
        return jsonResponse({ id: created.id, ...created }, 201, request, env);
      }

      // Single Note Routes: /api/notes/:id
      const singleNoteMatch = path.match(/^\/api\/notes\/([^/]+)$/);
      if (singleNoteMatch) {
        const noteId = singleNoteMatch[1];

        if (method === "GET") {
          const note = await getNoteById(noteId, env);
          if (!note) {
            return jsonResponse({ error: "Note not found." }, 404, request, env);
          }
          return jsonResponse(note, 200, request, env);
        }

        if (method === "PUT") {
          const token = extractBearerToken(request);
          const user = await verifyUserToken(token, env);
          if (!user) {
            return jsonResponse({ error: "Unauthorized." }, 401, request, env);
          }

          const body = await parseBody(request);
          await updateNote(noteId, body, user.uid, env, token);
          publish(env, ctx, { type: "edit", id: noteId });
          return jsonResponse({ success: true }, 200, request, env);
        }

        if (method === "DELETE") {
          const token = extractBearerToken(request);
          const user = await verifyUserToken(token, env);
          if (!user) {
            return jsonResponse({ error: "Unauthorized." }, 401, request, env);
          }

          const deleted = await deleteNote(noteId, user.uid, env, token);
          if (!deleted) {
            return jsonResponse({ error: "Firestore did not confirm note deletion." }, 502, request, env);
          }
          publish(env, ctx, { type: "delete", id: noteId });
          if (deleted?.storageProvider === "cloudflare-do" && deleted.storagePath && env.PDF_STORE) {
            try {
              const stub = env.PDF_STORE.get(env.PDF_STORE.idFromName(deleted.storagePath));
              await stub.fetch("https://pdf-store.internal/file", {
                method: "DELETE",
                headers: { "X-Uploader-Id": user.uid }
              });
            } catch {}
          }
          return jsonResponse({ success: true }, 200, request, env);
        }
      }

      // Engagement Routes: /api/notes/:id/engagement, /like, /save, /download
      const engagementMatch = path.match(/^\/api\/notes\/([^/]+)\/engagement$/);
      if (engagementMatch && method === "GET") {
        const noteId = engagementMatch[1];
        const token = extractBearerToken(request);
        const user = token ? await verifyUserToken(token, env) : null;
        if (token && !user) return jsonResponse({ error: "Session expired." }, 401, request, env);
        const engagement = await getUserEngagement(noteId, user?.uid, env, token);
        return jsonResponse(engagement, 200, request, env);
      }

      const reaction = path.match(/^\/api\/notes\/([^/]+)\/(like|save)$/);
      if (reaction && method === "POST") {
        const [, id, action] = reaction;
        const token = extractBearerToken(request);
        const user = await verifyUserToken(token, env);
        if (!user) return jsonResponse({ error: "Sign in to continue." }, 401, request, env);
        const key = action === "save" ? "saved" : "liked";
        const raw = await request.text();
        let body;
        try { body = JSON.parse(raw || "{}"); } catch { body = null; }
        if (!body || typeof body !== "object" || Array.isArray(body) ||
            (Object.keys(body).length && typeof body[key] !== "boolean"))
          return jsonResponse({error:"Invalid interaction state."}, 400, request, env);
        const result = await setEngagement(id, user.uid, env, token, key, body[key]);
        if (result.changed) publish(env, ctx, { id, uid: user.uid, ...result });
        // Legacy Windows clients deserialize a dictionary of booleans.
        return jsonResponse(key in body ? result : { [key]:result[key] }, 200, request, env);
      }

      const downloadMatch = path.match(/^\/api\/notes\/([^/]+)\/download$/);
      if (downloadMatch && method === "POST") {
        const noteId = downloadMatch[1];
        const change = await recordDownload(noteId, env, extractBearerToken(request));
        publish(env, ctx, { id: noteId, ...change });
        return jsonResponse({ success: true }, 200, request, env);
      }

      // Comments Routes: /api/notes/:id/comments
      const commentsListMatch = path.match(/^\/api\/notes\/([^/]+)\/comments$/);
      if (commentsListMatch) {
        const noteId = commentsListMatch[1];

        if (method === "GET") {
          const options = paginationOptions(url.searchParams);
          const comments = options.paginated
            ? await getCommentPage(noteId, env, options)
            : await listComments(noteId, env);
          return jsonResponse(comments, 200, request, env);
        }

        if (method === "POST") {
          const token = extractBearerToken(request);
          const user = await verifyUserToken(token, env);
          if (!user) {
            return jsonResponse({ error: "Sign in before posting comments." }, 401, request, env);
          }

          const body = await parseBody(request);
          const comment = await addComment(noteId, body.text, user, env, token, body.requestId);
          if (comment.changed) publish(env, ctx, { id: noteId, comment: { id:comment.id, text:comment.text, userId:comment.userId, userName:comment.userName, createdAt:comment.createdAt },
            commentCount: comment.commentCount, version: comment.version });
          return jsonResponse(comment, 201, request, env);
        }
      }

      const deleteCommentMatch = path.match(/^\/api\/notes\/([^/]+)\/comments\/([^/]+)$/);
      if (deleteCommentMatch && method === "DELETE") {
        const [, noteId, commentId] = deleteCommentMatch;
        const token = extractBearerToken(request);
        const user = await verifyUserToken(token, env);
        if (!user) {
          return jsonResponse({ error: "Unauthorized." }, 401, request, env);
        }

        const change = await deleteComment(noteId, commentId, user.uid, env, false, token);
        if (change.changed) publish(env, ctx, { id: noteId, removed: commentId, ...change });
        return jsonResponse({ success: true }, 200, request, env);
      }

      // 404 Route Not Found
      return jsonResponse({ error: `Not Found: ${method} ${path}` }, 404, request, env);
    } catch (error) {
      console.error("API Error:", error);
      return jsonResponse(
        {
          error: error.message || "An unexpected error occurred."
        },
        error.status || 500,
        request,
        env
      );
    }
  }
};
