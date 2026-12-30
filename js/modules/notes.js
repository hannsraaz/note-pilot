/**
 * NotePilot Notes Data Module
 * Interacts with the backend REST endpoints.
 * Never connects directly to third-party APIs with secret keys.
 */

import { BRANCHES, getBranch } from "./constants.js";
import { apiRequest } from "./api.js";
import { parseTags } from "./utils.js";

export function renderBranchFields(form, selected) {
  const fields = form.querySelector(".note-branches");
  fields.querySelectorAll("label").forEach(label => label.remove());
  for (const [code, name] of BRANCHES) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.name = "branches";
    input.value = code;
    input.checked = selected.includes(code);
    label.append(input, name);
    fields.append(label);
  }
}

export async function createNoteRecord(noteInput, uploadMeta, user) {
  const result = await apiRequest("/api/notes", {
    method: "POST",
    requiresAuth: true,
    body: {
      note: {
        title: noteInput.title,
        subject: noteInput.subject,
        semester: noteInput.semester,
        branches: noteInput.branches,
        category: noteInput.category,
        description: noteInput.description,
        tags: parseTags(noteInput.tags)
      },
      uploadMeta
    }
  });

  return result.id;
}

export async function updateNoteRecord(noteId, payload, userId) {
  await apiRequest(`/api/notes/${noteId}`, {
    method: "PUT",
    requiresAuth: true,
    body: {
      title: payload.title,
      subject: payload.subject,
      semester: payload.semester,
      branches: payload.branches,
      category: payload.category,
      description: payload.description,
      tags: parseTags(payload.tags)
    }
  });
}

export async function deleteNoteRecord(noteId, userId) {
  const result = await apiRequest(`/api/notes/${noteId}`, {
    method: "DELETE",
    requiresAuth: true
  });
  if (result?.success !== true) throw new Error("Note deletion was not confirmed.");
}

export async function fetchTrendingNotes(limitCount = 6) {
  return await apiRequest(`/api/notes?filter=trending&limit=${limitCount}`);
}

export async function fetchRecentNotes(limitCount = 6) {
  return await apiRequest(`/api/notes?filter=recent&limit=${limitCount}`);
}

export async function fetchLibrarySummary() {
  const params = new URLSearchParams({ paginated: "true", summary: "true", limit: "30" });
  const branch = getBranch();
  if (branch) params.set("branch", branch);
  const result = await apiRequest(`/api/notes?${params}`);
  if (!Array.isArray(result)) return result;
  // Older Workers return a flat list without summary metadata.
  const semesters = Object.create(null);
  for (const note of result) semesters[note.semester] = (semesters[note.semester] || 0) + 1;
  return { notes: result, stats: { semesters }, trending: await fetchTrendingNotes(5), legacy: true };
}

export async function fetchBrowseNotes({ search = "", semester = "all", category = "all", limitCount = 24 } = {}) {
  const params = new URLSearchParams();
  if (getBranch()) params.set("branch", getBranch());
  if (semester && semester !== "all") params.set("semester", semester);
  if (category && category !== "all") params.set("category", category);
  if (search && search.trim()) params.set("search", search.trim());
  params.set("limit", String(limitCount));

  return await apiRequest(`/api/notes?${params.toString()}`);
}

export async function fetchNoteById(noteId) {
  if (!noteId) return null;
  try {
    return await apiRequest(`/api/notes/${noteId}`);
  } catch {
    return null;
  }
}

export async function fetchRelatedNotes(note, limitCount = 3) {
  if (!note) return [];
  const allRecent = await fetchBrowseNotes({ semester: note.semester, limitCount: 18 });
  return allRecent
    .filter((item) => item.id !== note.id && (item.subjectLower === note.subjectLower || item.semester === note.semester))
    .slice(0, limitCount);
}

export async function fetchUserUploads(userId) {
  if (!userId) return [];
  return await apiRequest(`/api/users/${userId}/uploads`);
}

// Each new search owns its cursor and visible IDs. A slow previous response
// must never append to the new search or re-enable its button.
export function createNotePager(button, render, renderHomeSummary) {
  const status = button.previousElementSibling;
  let current;

  function showCount(state) {
    const count = state.notes.size;
    status.textContent = count ? `${count} ${count === 1 ? "note" : "notes"} shown` : "";
    if (state.finished && state.path.endsWith("/saved") && state.stats?.total > count) {
      status.textContent += " Some bookmarked notes are unavailable.";
    }
  }

  async function load(state) {
    if (!state || state.loading || state.finished) return;
    state.loading = true;
    if (state === current) {
      button.disabled = true;
      button.textContent = "Loading…";
      status.textContent = "Loading notes…";
    }
    try {
      const params = new URLSearchParams({ paginated: "true", limit: "30", ...state.filters });
      if (!state.filters.branch) params.delete("branch");
      if (state.cursor) {
        params.set("cursor", state.cursor);
        params.delete("summary");
      }
      const result = await apiRequest(`${state.path}?${params}`, { requiresAuth: state.requiresAuth });
      // An older Worker can still serve the first page during a rollout.
      const page = Array.isArray(result) ? { notes: result, legacy: true } : result;
      if (Array.isArray(result) && params.has("summary")) {
        const semesters = Object.create(null);
        for (const n of result) semesters[n.semester] = (semesters[n.semester] || 0) + 1;
        page.stats = {
          total: result.length, semesters,
          contributors: new Set(result.map(n => n.uploaderId).filter(Boolean)).size,
          downloads: result.reduce((sum, n) => sum + Number(n.downloadCount || 0), 0),
          likes: result.reduce((sum, n) => sum + Number(n.likeCount || 0), 0)
        };
        if (renderHomeSummary) page.trending = await fetchTrendingNotes(5);
      }
      if (renderHomeSummary && (state.filters.branch || "") !== getBranch()) return;
      // The landing summary is independent of an in-flight search.
      if (page.stats && renderHomeSummary) renderHomeSummary(page);
      if (state !== current) return;
      const merged = new Map(state.notes);
      for (const note of page.notes) {
        if (!state.removed.has(note.id)) merged.set(note.id, note);
      }
      render([...merged.values()], page);
      state.notes = merged;
      if (page.stats) state.stats = page.stats;
      state.cursor = page.nextCursor;
      state.finished = !page.hasMore || !page.nextCursor;
      button.hidden = state.finished;
      button.textContent = "Load More";
      showCount(state);
    } catch (error) {
      if (state.filters.summary && !state.cursor && renderHomeSummary && (state.filters.branch || "") === getBranch()) {
        renderHomeSummary({ error });
      }
      if (state !== current) return;
      status.textContent = "Could not load notes. Try again.";
      button.hidden = false;
      button.textContent = "Retry";
    } finally {
      state.loading = false;
      if (state === current) button.disabled = false;
    }
  }

  button.addEventListener("click", () => load(current));
  function start(path, filters = {}, { requiresAuth = false, summaryOnly = false } = {}) {
    const state = { path, filters, requiresAuth, notes: new Map(), removed: new Set() };
    if (!summaryOnly) {
      current = state;
      button.hidden = true;
    }
    return load(state);
  }
  start.reset = () => {
    current = null;
    button.hidden = true;
    button.disabled = false;
    button.textContent = "Load More";
    status.textContent = "";
  };
  start.get = id => current?.notes.get(id);
  start.stats = () => current?.stats;
  start.patch = note => {
    const item = start.get(note.id);
    if (!item) return;
    Object.assign(item, note);
    render([...current.notes.values()], {stats:current.stats, hasMore:!current.finished});
  };
  start.remove = id => {
    const item = start.get(id);
    if (!current?.notes.delete(id)) return;
    for (const [total,key] of [["likes","likeCount"],["downloads","downloadCount"]]) {
      if (current.stats && total in current.stats)
        current.stats[total] = Math.max(0,current.stats[total] - (item[key] || 0));
    }
    current.removed.add(id);
    if (current.stats) current.stats.total = Math.max(0, current.stats.total - 1);
    render([...current.notes.values()], { stats: current.stats, hasMore: !current.finished });
    showCount(current);
  };
  return start;
}

export async function fetchSavedNotes(userId) {
  if (!userId) return [];
  return await apiRequest(`/api/users/${userId}/saved`, {
    requiresAuth: true
  });
}

export async function getUserEngagementState(noteId, userId) {
  if (!userId || !noteId) {
    return { liked: false, saved: false };
  }

  return apiRequest(`/api/notes/${noteId}/engagement`, {requiresAuth:true});
}

export function setInteraction(noteId, key, value) {
  const action = key === "liked" ? "like" : "save";
  return apiRequest("/api/notes/" + encodeURIComponent(noteId) + "/" + action, {
    method:"POST", requiresAuth:true, body:{[key]:value}
  });
}

export async function toggleLikeNote(noteId, userId) {
  const result = await apiRequest(`/api/notes/${noteId}/like`, {
    method: "POST",
    requiresAuth: true
  });
  return Boolean(result.liked);
}

export async function toggleSavedNote(noteId, userId) {
  const result = await apiRequest(`/api/notes/${noteId}/save`, {
    method: "POST",
    requiresAuth: true
  });
  return Boolean(result.saved);
}

export async function recordNoteDownload(noteId) {
  try {
    await apiRequest(`/api/notes/${noteId}/download`, { method: "POST" });
  } catch {
    // Non-critical metric increment
  }
}

export async function fetchComments(noteId) {
  if (!noteId) return [];
  return await apiRequest(`/api/notes/${noteId}/comments`);
}

export function createCommentPager(noteId, render) {
  const visible = new Map();
  const removed = new Set();
  let cursor = "";
  let loading = false;
  let finished = false;
  let failed = false;

  function update() {
    render([...visible.values()], { loading, finished, failed });
  }

  async function load() {
    if (loading || finished) return;
    const params = new URLSearchParams({ paginated: "true", limit: "20" });
    if (cursor) params.set("cursor", cursor);
    loading = true;
    failed = false;
    try {
      update();
      const result = await apiRequest(`/api/notes/${noteId}/comments?${params}`);
      const page = Array.isArray(result) ? { comments: result } : result;
      for (const comment of page.comments) {
        if (!removed.has(comment.id)) visible.set(comment.id, comment);
      }
      cursor = page.nextCursor;
      finished = !page.hasMore || !cursor;
    } catch {
      failed = true;
    } finally {
      loading = false;
      update();
    }
  }

  return {
    load,
    async refresh() {
      if (loading) return;
      const snapshot = new Map(visible);
      try {
        const page = await apiRequest("/api/notes/" + noteId + "/comments?paginated=true&limit=20");
        for (const [id, item] of snapshot) {
          if (!item.pending && visible.get(id) === item && !page.hasMore) visible.delete(id);
        }
        for (const item of page.comments) if (!removed.has(item.id)) visible.set(item.id, item);
        const ordered = [...visible.values()].sort((a,b) => Date.parse(b.createdAt)-Date.parse(a.createdAt));
        visible.clear();
        for (const item of ordered) visible.set(item.id,item);
        update();
      } catch { /* Retain the loaded discussion while disconnected. */ }
    },
    discard(id) {
      visible.delete(id);
      update();
    },
    prepend(comment) {
      if (removed.has(comment.id)) return;
      const previous = [...visible.values()];
      visible.clear();
      visible.set(comment.id, comment);
      for (const item of previous) if (item.id !== comment.id) visible.set(item.id, item);
      update();
    },
    remove(id) {
      removed.add(id);
      visible.delete(id);
      update();
    }
  };
}

export async function addCommentToNote(noteId, user, text, requestId = crypto.randomUUID()) {
  return await apiRequest(`/api/notes/${noteId}/comments`, {
    method: "POST",
    requiresAuth: true,
    body: { text, requestId }
  });
}

export async function deleteCommentFromNote(noteId, commentId, userId) {
  await apiRequest(`/api/notes/${noteId}/comments/${commentId}`, {
    method: "DELETE",
    requiresAuth: true
  });
}
