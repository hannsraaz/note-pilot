/**
 * Firebase Auth and Firestore REST API Client for Cloudflare Workers
 * Uses the secret FIREBASE_API_KEY directly from Cloudflare Worker env
 */

const FIREBASE_AUTH_BASE = "https://identitytoolkit.googleapis.com/v1";
const SECURE_TOKEN_BASE = "https://securetoken.googleapis.com/v1";

function getFirestoreBase(env) {
  const projectId = env.FIREBASE_PROJECT_ID || "notepilot-8ebf4";
  return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
}

function firestoreFetch(url, options = {}, idToken) {
  const headers = new Headers(options.headers || {});
  if (idToken) {
    headers.set("Authorization", `Bearer ${idToken}`);
  }
  return fetch(url, { ...options, headers });
}

// ==========================================
// Firestore REST Value Converters
// ==========================================

export function fromFirestoreValue(val) {
  if (!val || typeof val !== "object") return null;
  if ("stringValue" in val) return val.stringValue;
  if ("integerValue" in val) return parseInt(val.integerValue, 10);
  if ("doubleValue" in val) return parseFloat(val.doubleValue);
  if ("booleanValue" in val) return val.booleanValue;
  if ("timestampValue" in val) return val.timestampValue;
  if ("nullValue" in val) return null;
  if ("arrayValue" in val) return (val.arrayValue?.values || []).map(fromFirestoreValue);
  if ("mapValue" in val) return fromFirestoreFields(val.mapValue?.fields || {});
  return null;
}

export function fromFirestoreFields(fields = {}) {
  const result = {};
  for (const [key, val] of Object.entries(fields)) {
    result[key] = fromFirestoreValue(val);
  }
  return result;
}

export function fromFirestoreDoc(doc) {
  if (!doc || !doc.fields) return null;
  const data = fromFirestoreFields(doc.fields);
  const id = doc.name ? doc.name.split("/").pop() : undefined;
  return {
    id,
    ...data,
    _createTime: doc.createTime,
    _updateTime: doc.updateTime
  };
}

export function toFirestoreValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === "string") return { stringValue: val };
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFirestoreValue) } };
  }
  if (val instanceof Date) {
    return { timestampValue: val.toISOString() };
  }
  if (typeof val === "object") {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function toFirestoreFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return fields;
}

// ==========================================
// Authentication Endpoints (Identity Toolkit)
// ==========================================

export async function signUpWithEmail(email, password, displayName, env) {
  const url = `${FIREBASE_AUTH_BASE}/accounts:signUp?key=${env.FIREBASE_API_KEY}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });

  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error?.message || "Failed to create account.");
    error.status = response.status === 400 ? 400 : 502;
    throw error;
  }

  // Update displayName if provided
  if (displayName) {
    await updateProfile(data.idToken, { displayName }, env);
  }

  // Sync profile to Firestore
  await syncUserProfile(data.localId, {
    uid: data.localId,
    email: data.email,
    displayName: displayName || "Student",
    photoURL: ""
  }, env, data.idToken);

  return {
    user: {
      uid: data.localId,
      email: data.email,
      displayName: displayName || "Student",
      photoURL: ""
    },
    token: data.idToken,
    refreshToken: data.refreshToken
  };
}

export async function signInWithEmail(email, password, env) {
  const url = `${FIREBASE_AUTH_BASE}/accounts:signInWithPassword?key=${env.FIREBASE_API_KEY}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });

  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error?.message || "Invalid credentials.");
    error.status = response.status === 400 ? 401 : 502;
    throw error;
  }

  // Sync profile to Firestore
  await syncUserProfile(data.localId, {
    uid: data.localId,
    email: data.email,
    displayName: data.displayName || "Student",
    photoURL: data.photoUrl || ""
  }, env, data.idToken);

  return {
    user: {
      uid: data.localId,
      email: data.email,
      displayName: data.displayName || "Student",
      photoURL: data.photoUrl || ""
    },
    token: data.idToken,
    refreshToken: data.refreshToken
  };
}

export async function signInWithGoogle(token, origin, env, tokenType) {
  const url = `${FIREBASE_AUTH_BASE}/accounts:signInWithIdp?key=${env.FIREBASE_API_KEY}`;
  const type = tokenType || (token.startsWith("ya29.") ? "access_token" : "id_token");
  const param = `${type}=${encodeURIComponent(token)}`;
  
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      postBody: `${param}&providerId=google.com`,
      requestUri: origin || "http://localhost",
      returnIdpCredential: true,
      returnSecureToken: true
    })
  });

  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error?.message || "Google sign-in failed.");
    error.status = response.status === 400 ? 401 : 502;
    throw error;
  }

  await syncUserProfile(data.localId, {
    uid: data.localId,
    email: data.email,
    displayName: data.displayName || "Student",
    photoURL: data.photoUrl || ""
  }, env, data.idToken);

  return {
    user: {
      uid: data.localId,
      email: data.email,
      displayName: data.displayName || "Student",
      photoURL: data.photoUrl || ""
    },
    token: data.idToken,
    refreshToken: data.refreshToken
  };
}

export async function updateProfile(idToken, { displayName, photoURL }, env) {
  const url = `${FIREBASE_AUTH_BASE}/accounts:update?key=${env.FIREBASE_API_KEY}`;
  const body = { idToken, returnSecureToken: true };
  if (displayName !== undefined) body.displayName = displayName;
  if (photoURL !== undefined) body.photoUrl = photoURL;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  return res.json();
}

export async function verifyUserToken(idToken, env) {
  if (!idToken) return null;

  const url = `${FIREBASE_AUTH_BASE}/accounts:lookup?key=${env.FIREBASE_API_KEY}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken })
  });

  if (!response.ok) {
    if (response.status === 400 || response.status === 401) return null;
    throw Object.assign(new Error("Authentication service unavailable. Please try again."), { status: 503 });
  }

  const data = await response.json();
  const user = data.users?.[0];
  if (!user) return null;

  return {
    uid: user.localId,
    email: user.email,
    displayName: user.displayName || "Student",
    photoURL: user.photoUrl || "",
    emailVerified: user.emailVerified
  };
}

export async function refreshIdToken(refreshToken, env) {
  const url = `${SECURE_TOKEN_BASE}/token?key=${env.FIREBASE_API_KEY}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken
    })
  });

  if (!response.ok) {
    throw Object.assign(new Error("Unable to refresh user token."), { status: response.status === 400 ? 401 : 503 });
  }

  const data = await response.json();
  return {
    token: data.id_token,
    refreshToken: data.refresh_token,
    userId: data.user_id
  };
}

// ==========================================
// Firestore Document and User Operations
// ==========================================

export async function syncUserProfile(uid, payload, env, idToken) {
  try {
    const base = getFirestoreBase(env);
    const now = new Date().toISOString();

    const existing = await getUserProfile(uid, env, idToken);

    const fields = {
      uid,
      displayName: payload.displayName || existing?.displayName || "Student",
      email: payload.email || existing?.email || "",
      photoURL: payload.photoURL || existing?.photoURL || "",
      providerId: payload.providerId || existing?.providerId || "firebase",
      lastLoginAt: now,
      createdAt: existing?.createdAt || now
    };

    const mask = Object.keys(fields).map((key) => `updateMask.fieldPaths=${encodeURIComponent(key)}`).join("&");
    const url = `${base}/users/${uid}?${mask}&key=${env.FIREBASE_API_KEY}`;
    const res = await firestoreFetch(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: toFirestoreFields(fields) })
    }, idToken);

    if (!res.ok) {
      console.warn("Unable to sync user profile:", res.status);
    }
    return res.ok;
  } catch (error) {
    // Profile persistence must not prevent a successful Firebase login.
    console.warn("User profile sync skipped:", error);
    return false;
  }
}

export async function getUserProfile(uid, env, idToken) {
  const base = getFirestoreBase(env);
  const url = `${base}/users/${uid}?key=${env.FIREBASE_API_KEY}`;
  const res = await firestoreFetch(url, {}, idToken);
  if (!res.ok) return null;
  const doc = await res.json();
  return fromFirestoreDoc(doc);
}

// ==========================================
// Notes Operations
// ==========================================

async function listNoteDocuments(env) {
  const url = new URL(`${getFirestoreBase(env)}/notes`);
  url.searchParams.set("pageSize", "100");
  url.searchParams.set("key", env.FIREBASE_API_KEY);
  const docs = [];
  while (true) {
    const res = await fetch(url.href);
    if (!res.ok) throw notesReadError();
    const data = await res.json();
    for (const doc of data.documents || []) docs.push(doc);
    if (!data.nextPageToken) break;
    url.searchParams.set("pageToken", data.nextPageToken);
  }
  return docs;
}

const branchCodes = new Set(["IT", "CSE", "ME", "ECE"]);

function checkedBranches(values) {
  if (!Array.isArray(values) || !values.length || values.some(value => !branchCodes.has(value))) {
    throw Object.assign(new Error("Select one or more valid branches."), { status: 400 });
  }
  return [...new Set(values)];
}

// Old clients omit branches. Existing documents stay untouched until an owner edits them.
function legacyBranches(subject) {
  return /^e[\s\-‐‑–—]*commerce$/i.test(String(subject || "").trim()) ? ["IT"] : ["IT", "CSE"];
}

// Keep private profiles and auth responses separate from these public records.
function publicName(name) {
  return /\S+@\S+\.\S+/.test(name) ? "Student" : name;
}

function readPublicRecord(doc, legacyEmailKey) {
  const record = fromFirestoreDoc(doc);
  if (!record) return null;
  // Older clients expect a string even when the field is no longer stored.
  record[legacyEmailKey] = "";
  for (const key of ["email", "userEmail", "uploaderEmail", "authorEmail"]) {
    if (Object.hasOwn(record, key)) record[key] = "";
  }
  return record;
}

function readComment(doc) {
  const comment = readPublicRecord(doc, "userEmail");
  if (comment) comment.userName = publicName(comment.userName);
  return comment;
}

function readNote(doc) {
  const note = readPublicRecord(doc, "uploaderEmail");
  if (note) {
    note.uploaderName = publicName(note.uploaderName);
    delete note.lastCommentId;
  }
  if (note && !note.branches?.length) note.branches = legacyBranches(note.subject);
  return note;
}

export async function listAllNotes(env) {
  return (await listNoteDocuments(env)).map(readNote).filter(Boolean);
}

function notesReadError() {
  return Object.assign(new Error("Could not load notes. Please try again."), { status: 503 });
}

function noteTime(note) {
  return new Date(note.createdAt || note._createTime || 0).getTime() || 0;
}

function compareRecent(a, b) {
  return noteTime(b) - noteTime(a) || (a.id === b.id ? 0 : a.id < b.id ? 1 : -1);
}

function compareTrending(a, b) {
  return (b.likeCount || 0) - (a.likeCount || 0) ||
    (b.downloadCount || 0) - (a.downloadCount || 0) || compareRecent(a, b);
}

function readCursor(value) {
  if (!value) return null;
  try {
    const { createdAt, id, indexed } = JSON.parse(value);
    if (typeof id === "string" && id && !id.includes("/") && typeof createdAt === "string" &&
        new Date(createdAt).toISOString() === createdAt) return { createdAt, id, indexed: indexed === true };
  } catch { /* Invalid JSON or date. */ }
  throw Object.assign(new Error("Invalid notes cursor."), { status: 400 });
}

async function readNoteDocuments(env, filters, after, limit) {
  if (!filters.length && !after) return listNoteDocuments(env);
  const query = { from: [{ collectionId: "notes" }] };
  if (filters.length) query.where = filters.length === 1 ? filters[0] : { compositeFilter: { op: "AND", filters } };
  const base = getFirestoreBase(env);
  if (after) {
    query.orderBy = ["createdAt", "__name__"].map(fieldPath => ({ field: { fieldPath }, direction: "DESCENDING" }));
    query.startAt = { before: false, values: [
      { stringValue: after.createdAt },
      { referenceValue: base.split("/v1/")[1] + "/notes/" + after.id }
    ] };
    query.limit = limit;
  }
  const res = await fetch(`${base}:runQuery?key=${env.FIREBASE_API_KEY}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ structuredQuery: query })
  });
  if (!res.ok) throw notesReadError();
  return (await res.json()).map(row => row.document).filter(Boolean);
}

export async function queryNotes({ filter, branch, semester, category, search, limit = 30, uploaderId,
  paginated = false, cursor, summary = false }, env) {
  if (branch) checkedBranches([branch]);
  const after = paginated ? readCursor(cursor) : null;
  const size = paginated ? Math.min(100, Math.max(1, Number(limit) || 30)) : Number(limit) || 30;
  const filters = Object.entries({ uploaderId, semester, category })
    .filter(([key, value]) => value && (key === "uploaderId" || value !== "all"))
    .map(([fieldPath, stringValue]) => ({ fieldFilter: { field: { fieldPath }, op: "EQUAL", value: { stringValue } } }));
  const term = search?.trim().toLowerCase();
  const matches = note => !term || String(note.searchText ||
    [note.title, note.subject, note.description, note.category, note.semester,
      Array.isArray(note.tags) ? note.tags.join(" ") : note.tags].join(" ")).toLowerCase().includes(term);
  // First page also checks for legacy timestamps/missing dates. Firestore orderBy
  // would omit undated documents and sort mixed field types out of time order.
  const notes = [];
  let indexed = after?.indexed ?? true;
  let start = after?.indexed ? after : null;
  do {
    const batchSize = term ? 100 : size + 1;
    // Legacy clients filter complete Firestore pages locally, including limit=all.
    const simpleFilter = filters.length === 1 && filters[0].fieldFilter.field.fieldPath === "semester";
    const docs = paginated || simpleFilter
      ? await readNoteDocuments(env, filters, start, batchSize)
      : await listNoteDocuments(env);
    for (const doc of docs) {
      const note = readNote(doc);
      if (!note || (branch && !note.branches.includes(branch)) || !matches(note)) continue;
      if (!paginated && filters.some(({ fieldFilter: f }) => note[f.field.fieldPath] !== f.value.stringValue)) continue;
      if (!start && doc.fields.createdAt?.stringValue !== new Date(noteTime(note)).toISOString()) indexed = false;
      if (!after || compareRecent(note, after) > 0) notes.push(note);
    }
    if (!start || docs.length < batchSize || notes.length > size) break;
    start = fromFirestoreDoc(docs.at(-1));
  } while (true);

  notes.sort(!paginated && filter === "trending" ? compareTrending : compareRecent);
  const page = notes.slice(0, size);
  if (!paginated) return page;
  const last = page.at(-1);
  const hasMore = notes.length > size;
  const result = { notes: page, hasMore, nextCursor: hasMore ? JSON.stringify({
    createdAt: new Date(noteTime(last)).toISOString(), id: last.id, indexed
  }) : null };
  if (summary && !after) {
    const semesters = Object.create(null);
    for (const note of notes) semesters[note.semester] = (semesters[note.semester] || 0) + 1;
    result.stats = {
      total: notes.length, semesters,
      contributors: new Set(notes.map(n => n.uploaderId).filter(Boolean)).size,
      downloads: notes.reduce((sum, n) => sum + Number(n.downloadCount || 0), 0),
      likes: notes.reduce((sum, n) => sum + Number(n.likeCount || 0), 0)
    };
    if (!uploaderId) result.trending = notes.sort(compareTrending).slice(0, 5);
  }
  return result;
}

export async function getNoteById(noteId, env, { forDeletion = false } = {}) {
  const base = getFirestoreBase(env);
  const url = `${base}/notes/${noteId}?key=${env.FIREBASE_API_KEY}`;
  const res = await fetch(url);
  if (forDeletion && !res.ok) {
    if (res.status === 404) throw Object.assign(new Error("Note not found."), { status: 404 });
    throw notesReadError();
  }
  if (!res.ok) return null;
  const doc = await res.json();
  if (forDeletion && !doc.fields?.uploaderId?.stringValue) throw notesReadError();
  return readNote(doc);
}

export async function createNote(noteInput, uploadMeta, user, env, idToken) {
  const base = getFirestoreBase(env);
  const now = new Date().toISOString();

  const title = (noteInput.title || "").trim();
  const subject = (noteInput.subject || "").trim();
  const description = (noteInput.description || "").trim();
  const category = (noteInput.category || "").trim();
  const semester = (noteInput.semester || "").trim();
  const tags = Array.isArray(noteInput.tags) ? noteInput.tags : [];
  const searchText = [title, subject, description, category, semester, tags.join(" ")].join(" ").toLowerCase();

  const noteData = {
    branches: noteInput.branches === undefined ? legacyBranches(subject) : checkedBranches(noteInput.branches),
    title,
    titleLower: title.toLowerCase(),
    subject,
    subjectLower: subject.toLowerCase(),
    semester,
    category,
    description,
    tags,
    searchText,
    uploaderId: user.uid,
    uploaderName: publicName(user.displayName) || "Student",
    uploaderPhotoURL: user.photoURL || "",
    storageProvider: uploadMeta.storageProvider || "firebase",
    storagePath: uploadMeta.storagePath || "",
    fileUrl: uploadMeta.fileUrl || "",
    downloadUrl: uploadMeta.downloadUrl || "",
    previewUrl: uploadMeta.previewUrl || "",
    fileName: uploadMeta.fileName || "",
    fileSize: Number(uploadMeta.fileSize || 0),
    likeCount: 0,
    bookmarkCount: 0,
    commentCount: 0,
    downloadCount: 0,
    createdAt: now,
    updatedAt: now
  };

  const url = `${base}/notes?key=${env.FIREBASE_API_KEY}`;
  const res = await firestoreFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fields: toFirestoreFields(noteData) })
  }, idToken);

  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error?.message || "Failed to create note record.");
  }

  const createdDoc = await res.json();
  return readNote(createdDoc);
}

export async function updateNote(noteId, payload, userId, env, idToken) {
  const existing = await getNoteById(noteId, env);
  if (!existing) {
    throw new Error("Note not found.");
  }
  if (existing.uploaderId !== userId) {
    throw new Error("You can only edit notes that you uploaded.");
  }

  const title = (payload.title ?? existing.title).trim();
  const subject = (payload.subject ?? existing.subject).trim();
  const description = (payload.description ?? existing.description).trim();
  const category = (payload.category ?? existing.category).trim();
  const semester = (payload.semester ?? existing.semester).trim();
  const tags = Array.isArray(payload.tags) ? payload.tags : existing.tags || [];
  const searchText = [title, subject, description, category, semester, tags.join(" ")].join(" ").toLowerCase();

  const updateFields = {
    ...(payload.branches === undefined ? {} : { branches: checkedBranches(payload.branches) }),
    title,
    titleLower: title.toLowerCase(),
    subject,
    subjectLower: subject.toLowerCase(),
    description,
    category,
    semester,
    tags,
    searchText,
    updatedAt: new Date().toISOString()
  };

  const base = getFirestoreBase(env);
  const mask = Object.keys(updateFields).map((k) => `updateMask.fieldPaths=${k}`).join("&");
  const url = `${base}/notes/${noteId}?${mask}&key=${env.FIREBASE_API_KEY}`;

  const res = await firestoreFetch(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fields: toFirestoreFields(updateFields) })
  }, idToken);

  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error?.message || "Failed to update note.");
  }

  return true;
}

export async function deleteNote(noteId, userId, env, idToken) {
  const existing = await getNoteById(noteId, env, { forDeletion: true });
  if (existing.uploaderId !== userId) {
    throw Object.assign(new Error("You can only delete notes that you uploaded."), { status: 403 });
  }

  // Delete comments subcollection first
  const comments = await listComments(noteId, env, { forDeletion: true });
  for (const comment of comments) {
    await deleteComment(noteId, comment.id, userId, env, true, idToken);
  }

  const base = getFirestoreBase(env);
  const url = `${base}/notes/${noteId}?key=${env.FIREBASE_API_KEY}`;
  const res = await firestoreFetch(url, { method: "DELETE" }, idToken);
  return res.ok ? existing : null;
}

// ==========================================
// Engagement: Like, Save, Download Counters
// ==========================================

export async function getUserEngagement(noteId, userId, env, idToken) {
  if (!userId) return { liked: false, saved: false };

  const base = getFirestoreBase(env);
  const [likeRes, saveRes] = await Promise.all([
    firestoreFetch(`${base}/users/${userId}/likedNotes/${noteId}?key=${env.FIREBASE_API_KEY}`, {}, idToken),
    firestoreFetch(`${base}/users/${userId}/savedNotes/${noteId}?key=${env.FIREBASE_API_KEY}`, {}, idToken)
  ]);

  if ([likeRes, saveRes].some(r => ![200,404].includes(r.status))) throw failure("Could not read engagement.");
  return {
    liked: likeRes.status === 200,
    saved: saveRes.status === 200
  };
}

const failure = (message, status = 503) => Object.assign(new Error(message), { status });

function segment(id) {
  if (!/^[\w.-]{1,256}$/.test(id) || id === "." || id === "..") throw failure("Invalid identifier.", 400);
  return id;
}

async function commit(env, token, writes) {
  const res = await firestoreFetch(getFirestoreBase(env) + ":commit?key=" + env.FIREBASE_API_KEY, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ writes })
  }, token);
  if (res.ok) return res.json();
  const reason = (await res.json().catch(() => ({}))).error?.status;
  if (res.status === 409 || ["FAILED_PRECONDITION", "ALREADY_EXISTS", "ABORTED"].includes(reason)) return null;
  throw failure("Could not confirm this change.", [401,403].includes(res.status) ? res.status : 503);
}

// A compare-and-swap on the parent serializes changes even across Worker isolates.
// A stale membership read cannot double-count: creation and deletion are conditional too.
async function change(noteId, env, token, path, field, decide) {
  const base = getFirestoreBase(env);
  const parent = "notes/" + segment(noteId);
  const name = base.slice(base.indexOf("projects/"));
  async function read(key) {
    const res = await firestoreFetch(base + "/" + key + "?key=" + env.FIREBASE_API_KEY, {}, token);
    if (res.status === 404) return null;
    if (!res.ok) throw failure("Could not verify the current state.", res.status === 403 ? 403 : 503);
    return res.json();
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const [doc, member] = await Promise.all([read(parent), read(path)]);
    if (!doc) throw failure("Note not found.", 404);
    if (!doc.updateTime) throw failure("Missing document version.");
    const note = readNote(doc);
    const before = Math.max(0, Number(note[field]) || 0);
    const { add, data, result } = decide(member, note);
    if (add === !!member) return { ...result, [field]: before, version: doc.updateTime, changed: false };
    const count = Math.max(0, before + (add ? 1 : -1));
    const fields = { [field]: count };
    if (field === "commentCount") fields.lastCommentId = path.split("/").pop();
    const target = name + "/" + path;
    const writes = [
      add ? { update: { name: target, fields: toFirestoreFields(data) }, currentDocument: { exists: false } }
          : { delete: target, currentDocument: { updateTime: member.updateTime } },
      { update: { name: name + "/" + parent, fields: toFirestoreFields(fields) },
        updateMask: { fieldPaths: Object.keys(fields) }, currentDocument: { updateTime: doc.updateTime } }
    ];
    let saved;
    try {
      saved = await commit(env, token, writes);
    } catch (error) {
      // Rules can evaluate against a newer counter before testing currentDocument.
      if (error.status !== 403 || (await read(parent))?.updateTime === doc.updateTime) throw error;
    }
    if (saved) return { ...result, [field]: count, version: saved.writeResults[1].updateTime, changed: true };
    await new Promise(resolve => setTimeout(resolve, (5 + Math.random()*12) * 2**attempt));
  }
  throw failure("This note is busy. Try again.", 409);
}

export function setEngagement(noteId, uid, env, token, key, desired) {
  if (desired !== undefined && typeof desired !== "boolean") throw failure("Expected a boolean state.", 400);
  const path = 'users/' + segment(uid) + '/' + key + 'Notes/' + segment(noteId);
  return change(noteId, env, token, path, key === "liked" ? "likeCount" : "bookmarkCount", member => {
    const add = desired ?? !member;
    return { add, result: { [key]: add }, data: { noteId, createdAt: new Date().toISOString() } };
  });
}

export async function recordDownload(noteId, env, idToken) {
  const base = getFirestoreBase(env);
  const document = base.slice(base.indexOf("projects/")) + "/notes/" + segment(noteId);
  const saved = await commit(env, idToken, [{ transform: { document, fieldTransforms: [
    { fieldPath: "downloadCount", increment: { integerValue: "1" } }
  ] }, currentDocument: { exists: true } }]);
  if (!saved) throw failure("Download count unavailable.", 409);
  const write = saved.writeResults[0];
  return { downloadCount: Number(write.transformResults[0].integerValue), version: write.updateTime };
}

// The legacy array endpoint and parent-note cleanup still use listComments.
export async function getCommentPage(noteId, env, { cursor, limit }) {
  const size = Math.max(1, Math.min(20, limit || 20));
  const after = readCursor(cursor);
  const parent = `${getFirestoreBase(env)}/notes/${noteId}`;
  const from = [{ collectionId: "comments" }];
  const unavailable = () => Object.assign(new Error("Could not load comments."), { status: 503 });
  async function query(method, body) {
    const response = await fetch(`${parent}:${method}?key=${env.FIREBASE_API_KEY}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
    });
    if (!response.ok) throw unavailable();
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.some(row => row.error)) throw unavailable();
    return rows;
  }

  // Ordering by createdAt excludes undated records. Check once per thread
  // whether every comment uses the app's ISO string format.
  async function count(where) {
    const rows = await query("runAggregationQuery", { structuredAggregationQuery: {
      structuredQuery: { from, where }, aggregations: [{ alias: "total", count: {} }]
    } });
    const total = Number(rows.find(row => row.result)?.result.aggregateFields?.total?.integerValue);
    if (!Number.isSafeInteger(total)) throw unavailable();
    return total;
  }
  let indexed = after?.indexed;
  if (!after) {
    const [total, dated] = await Promise.all([
      count(), count({ fieldFilter: { field: { fieldPath: "createdAt" },
        op: "GREATER_THAN_OR_EQUAL", value: { stringValue: "0000-" } } })
    ]);
    indexed = total === dated;
  }

  const structuredQuery = { from, select: {
    fields: ["text", "userId", "userName", "userPhotoURL", "createdAt"].map(fieldPath => ({ fieldPath }))
  } };
  if (indexed) {
    structuredQuery.orderBy = ["createdAt", "__name__"].map(fieldPath =>
      ({ field: { fieldPath }, direction: "DESCENDING" }));
    structuredQuery.limit = size + 1;
    if (after) {
      structuredQuery.startAt = { before: false, values: [
        { stringValue: after.createdAt },
        { referenceValue: `${parent.split("/v1/")[1]}/comments/${after.id}` }
      ] };
    }
  }
  const rows = await query("runQuery", { structuredQuery });
  let items = rows.filter(row => row.document).map(({ document }) => {
    const fields = fromFirestoreFields(document.fields);
    return {
      id: document.name.split("/").pop(), text: fields.text, userId: fields.userId,
      userName: publicName(fields.userName), userPhotoURL: fields.userPhotoURL,
      createdAt: fields.createdAt || document.createTime
    };
  });
  if (!indexed) {
    items.sort(compareRecent);
    if (after) items = items.filter(item => compareRecent(item, after) > 0);
  }
  const comments = items.slice(0, size);
  const last = comments.at(-1);
  const hasMore = items.length > size;
  return { comments, hasMore, nextCursor: hasMore ? JSON.stringify({
    createdAt: new Date(noteTime(last)).toISOString(), id: last.id, indexed
  }) : null };
}

export async function listComments(noteId, env, { forDeletion = false } = {}) {
  const base = getFirestoreBase(env);
  const url = `${base}/notes/${noteId}/comments?pageSize=100&key=${env.FIREBASE_API_KEY}`;
  const res = await fetch(url);
  if (forDeletion && !res.ok) {
    throw Object.assign(new Error("Could not check comments. Note deletion stopped."), { status: 503 });
  }
  if (!res.ok) return [];
  const data = await res.json();
  const docs = data.documents || [];
  const comments = docs.map(readComment).filter(Boolean);

  comments.sort((a, b) => {
    const timeA = new Date(a.createdAt || a._createTime || 0).getTime();
    const timeB = new Date(b.createdAt || b._createTime || 0).getTime();
    return timeB - timeA;
  });

  return comments;
}

export async function addComment(noteId, text, user, env, idToken, requestId = crypto.randomUUID()) {
  const value = typeof text === "string" && text.trim();
  if (!value || !/^[\w-]{16,64}$/.test(requestId)) throw failure("Invalid comment or request ID.", 400);
  const id = segment(requestId);
  const data = { text: value, userId: user.uid, userName: publicName(user.displayName) || "Student",
    userPhotoURL: user.photoURL || "", createdAt: new Date().toISOString() };
  return change(noteId, env, idToken, 'notes/' + segment(noteId) + '/comments/' + id, "commentCount", member => {
    const existing = member && readComment(member);
    if (existing && (existing.userId !== user.uid || existing.text !== value)) throw failure("Comment ID in use.", 409);
    return { add: true, data, result: existing || { id, ...data, userEmail: "" } };
  });
}

export async function deleteComment(noteId, commentId, userId, env, force = false, idToken) {
  const path = 'notes/' + segment(noteId) + '/comments/' + segment(commentId);
  try {
    return await change(noteId, env, idToken, path, "commentCount", (member, note) => {
      if (member && fromFirestoreDoc(member).userId !== userId && note.uploaderId !== userId)
        throw failure("You can only delete your own comments.", 403);
      return { add: false, result: { success: true } };
    });
  } catch (error) {
    if (force) throw failure("Comment deletion failed. Note deletion stopped.");
    throw error;
  }
}

// ==========================================
// User Saved Notes and Uploads
// ==========================================

export async function getSavedNotesPage(userId, env, idToken, { limit, cursor, idsOnly }) {
  const size = Math.max(1, Math.min(30, limit || 30));
  const base = getFirestoreBase(env);
  const parent = `${base}/users/${userId}`;
  const root = base.split("/v1/")[1];
  const from = [{ collectionId: "savedNotes" }];
  let after = readCursor(cursor);

  async function request(endpoint, body) {
    const response = await firestoreFetch(`${endpoint}?key=${env.FIREBASE_API_KEY}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
    }, idToken);
    if (!response.ok) throw notesReadError();
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.some(row => row.error)) throw notesReadError();
    return rows;
  }

  async function count(where) {
    const rows = await request(parent + ":runAggregationQuery", {
      structuredAggregationQuery: {
        structuredQuery: { from, where }, aggregations: [{ alias: "total", count: {} }]
      }
    });
    const total = Number(rows.find(row => row.result)?.result.aggregateFields?.total?.integerValue);
    if (!Number.isSafeInteger(total)) throw notesReadError();
    return total;
  }

  // New saves use ISO strings. A date-ordered query alone would silently
  // exclude undated bookmarks and mix native timestamps with strings.
  let indexed = after?.indexed;
  let stats;
  if (!after) {
    const [total, dated] = await Promise.all([
      count(),
      count({ fieldFilter: { field: { fieldPath: "createdAt" }, op: "GREATER_THAN_OR_EQUAL",
        value: { stringValue: "0000-" } } })
    ]);
    indexed = total === dated;
    stats = { total };
  }

  const query = { from };
  if (indexed) {
    query.orderBy = ["createdAt", "__name__"].map(fieldPath => ({ field: { fieldPath }, direction: "DESCENDING" }));
  }
  const notes = [];
  let hasMore = false;
  let legacy;
  // Bound work when many bookmarks point to deleted notes. Continue from
  // the last examined bookmark, including when a whole batch is missing.
  for (let batch = 0; batch < 5; batch++) {
    if (after && indexed) {
      query.startAt = { before: false, values: [
        { stringValue: after.createdAt },
        { referenceValue: `${root}/users/${userId}/savedNotes/${after.id}` }
      ] };
    }
    const remaining = size - notes.length;
    if (indexed) query.limit = remaining + 1;
    let bookmarks = legacy;
    if (!bookmarks) {
      const rows = await request(parent + ":runQuery", { structuredQuery: query });
      bookmarks = rows.filter(row => row.document).map(({ document }) => ({
        id: document.name.split("/").pop(),
        createdAt: fromFirestoreValue(document.fields?.createdAt) || document.createTime
      }));
      if (!indexed) {
        bookmarks.sort(compareRecent);
        if (after) bookmarks = bookmarks.filter(item => compareRecent(item, after) > 0);
      }
    }
    if (!bookmarks.length) {
      hasMore = false;
      break;
    }
    if (idsOnly) {
      const selected = bookmarks.slice(0, remaining);
      notes.push(...selected.map(({id}) => ({id})));
      after = selected.at(-1);
      hasMore = selected.length < bookmarks.length;
      break;
    }
    const names = bookmarks.slice(0, remaining).map(item => `${root}/notes/${item.id}`);
    const results = await request(base + ":batchGet", { documents: names });
    const byName = new Map();
    for (const row of results) {
      if (row.found) byName.set(row.found.name, readNote(row.found));
      if (row.missing) byName.set(row.missing, null);
    }
    for (const name of names) {
      if (!byName.has(name)) throw notesReadError();
      const note = byName.get(name);
      if (note) notes.push(note);
    }
    after = bookmarks[names.length - 1];
    hasMore = names.length < bookmarks.length;
    if (!hasMore || notes.length === size) break;
    if (!indexed) legacy = bookmarks.slice(names.length);
  }
  return { notes, stats, hasMore, nextCursor: hasMore ? JSON.stringify({
    createdAt: new Date(noteTime(after)).toISOString(), id: after.id, indexed
  }) : null };
}

export async function getUserSavedNotes(userId, env, idToken) {
  const base = getFirestoreBase(env);
  const url = `${base}/users/${userId}/savedNotes?pageSize=100&key=${env.FIREBASE_API_KEY}`;
  const res = await firestoreFetch(url, {}, idToken);
  if (!res.ok) return [];
  const data = await res.json();
  const docs = data.documents || [];
  const savedItems = docs.map(fromFirestoreDoc).filter(Boolean);

  const notes = await Promise.all(
    savedItems.map(async (savedItem) => {
      try {
        return await getNoteById(savedItem.id, env);
      } catch {
        return null;
      }
    })
  );

  return notes.filter(Boolean);
}
