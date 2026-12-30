import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import worker from "../src/index.js";
import { toFirestoreFields } from "../src/firebase.js";
import { renderNoteCard } from "../../js/modules/ui.js";

const env = { FIREBASE_PROJECT_ID: "demo-test", FIREBASE_API_KEY: "fake" };
const email = "private@example.test";
const date = "2026-01-02T00:00:00.000Z";
const author = { localId: "owner", displayName: "Sam", email };
const root = "projects/demo-test/databases/(default)/documents/";
const doc = (name, fields) => ({ updateTime:date, name: root + name, fields: toFirestoreFields(fields) });
const note = { title: "Math", uploaderId: "owner", uploaderName: "Sam", uploaderEmail: email,
  uploaderPhotoURL: "https://example.test/avatar", subject: "Math", createdAt: date };
const comment = { text: "Thanks", userName: "Sam", userId: "owner", userEmail: email, createdAt: date };

function mockFirebase(t, name = "Sam") {
  const writes = [];
  const oldNote = doc("notes/n", { ...note, uploaderName: name });
  const oldComment = doc("notes/n/comments/c", { ...comment, userName: name });
  const saved = doc("users/owner/savedNotes/n", { createdAt: date });
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path.endsWith("accounts:lookup")) return Response.json({ users: [{ ...author, displayName: name }] });
    if (path.endsWith("/users/owner")) return Response.json(doc("users/owner", { email }));
    if (path.endsWith(":runAggregationQuery")) return Response.json([
      { result: { aggregateFields: { total: { integerValue: "1" } } } }
    ]);
    if (path.endsWith(":batchGet")) return Response.json([{ found: oldNote }]);
    if (path.endsWith(":runQuery")) return Response.json([{ document:
      path.includes("/users/") ? saved : path.includes("/notes/n:") ? oldComment : oldNote }]);
    if (path.endsWith(":commit")) {
      writes.push(JSON.parse(options.body).writes[0].update.fields);
      return Response.json({writeResults:[{},{updateTime:date}]});
    }
    if (path.includes("/comments/")) return Response.json({}, {status:404});
    if (options.method === "PATCH") return Response.json({});
    if (options.method === "POST") {
      const { fields } = JSON.parse(options.body);
      writes.push(fields);
      return Response.json({ name: path.endsWith("/comments") ? oldComment.name : oldNote.name, fields });
    }
    if (path.endsWith("/notes/n")) return Response.json(oldNote);
    if (path.endsWith("/savedNotes")) return Response.json({ documents: [saved] });
    if (path.endsWith("/comments")) return Response.json({ documents: [oldComment] });
    assert.ok(path.endsWith("/notes"), path);
    return Response.json({ documents: [oldNote] });
  });
  return writes;
}

async function api(path, { signedIn = false, body } = {}) {
  const request = new Request("https://local.test/api/" + path, {
    method: body ? "POST" : "GET", body: body && JSON.stringify(body),
    headers: { "Content-Type": "application/json", ...(signedIn && { Authorization: "Bearer demo" }) }
  });
  const response = await worker.fetch(request, env, {});
  assert.equal(response.status, body ? 201 : 200, path);
  return response.json();
}

test("old notes keep their attribution and blank email across public, trending and saved results", async t => {
  mockFirebase(t);
  for (const path of ["notes", "notes/n", "notes?paginated=true&summary=true&branch=IT",
    "users/owner/uploads?paginated=true", "users/owner/saved", "users/owner/saved?paginated=true"]) {
    const result = await api(path, { signedIn: path.includes("/saved") });
    assert.ok(!JSON.stringify(result).includes(email), path);
    const item = result.notes?.[0] || result[0] || result;
    assert.equal(item.uploaderEmail, "");
    assert.equal(item.uploaderName, "Sam");
    assert.equal(item.uploaderId, "owner");
    assert.equal(item.uploaderPhotoURL, note.uploaderPhotoURL);
    if (path.includes("summary")) assert.equal(result.trending[0].uploaderEmail, "");
  }
});

test("old comment arrays keep blank userEmail and comment pages still omit it", async t => {
  mockFirebase(t);
  const [legacy] = await api("notes/n/comments");
  assert.equal(legacy.userEmail, "");
  const { comments: [page] } = await api("notes/n/comments?paginated=true");
  assert.equal("userEmail" in page, false);
  for (const item of [legacy, page]) {
    assert.equal(item.userId, "owner");
    assert.equal(item.userName, "Sam");
    assert.equal(item.text, "Thanks");
    assert.ok(!JSON.stringify(item).includes(email));
  }
});

test("new notes and comments never persist account emails and return compatible strings", async t => {
  const writes = mockFirebase(t, email);
  const created = await api("notes", { signedIn: true, body: { note, uploadMeta: {} } });
  const posted = await api("notes/n/comments", { signedIn: true, body: comment });
  assert.equal(writes.length, 2);
  for (const fields of writes) {
    assert.equal("uploaderEmail" in fields || "userEmail" in fields, false);
    assert.ok(!JSON.stringify(fields).includes(email));
  }
  assert.equal(created.uploaderEmail, "");
  assert.equal(posted.userEmail, "");
  assert.equal(created.uploaderName, "Student");
  assert.equal(posted.userName, "Student");
  assert.equal((await api("notes/n")).uploaderName, "Student");
  assert.equal((await api("notes/n/comments?paginated=true")).comments[0].userName, "Student");
});

test("owner profile and signed-in session retain the private email", async t => {
  mockFirebase(t);
  assert.equal((await api("auth/me", { signedIn: true })).user.email, email);
  assert.equal((await api("users/owner", { signedIn: true })).email, email);
});

test("public note cards and details no longer bind uploaderEmail from an older Worker", async () => {
  const card = renderNoteCard(note);
  assert.ok(card.includes("Sam") && card.includes("Campus uploader") && !card.includes(email));
  for (const path of ["../../note.html", "../../js/note.js"]) {
    const source = await readFile(new URL(path, import.meta.url), "utf8");
    assert.ok(!source.includes("uploaderEmail"));
  }
});
