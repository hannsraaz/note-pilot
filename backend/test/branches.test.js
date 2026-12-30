import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { createNote, updateNote, getNoteById, toFirestoreFields } from "../src/firebase.js";
import { BRANCHES } from "../../js/modules/constants.js";

const env = { FIREBASE_PROJECT_ID: "demo-test", FIREBASE_API_KEY: "dummy" };
const user = { uid: "owner" };
function doc(id, subject, branches) {
  const data = { title: subject, subject, semester: "Semester 6", category: "Exam", description: "",
    uploaderId: user.uid, createdAt: new Date(1700000000000 + id).toISOString() };
  if (branches) data.branches = branches;
  return { name: "notes/" + id, fields: toFirestoreFields(data) };
}
async function request(params) {
  return worker.fetch(new Request("https://local.test/api/notes?" + new URLSearchParams(params)), env, {});
}
test("legacy assignments apply before totals, trending, searches and semester filters", async t => {
  const docs = Array.from({ length: 42 }, (_, i) => doc(i,
    ["E commerce", "E-Commerce", "ecommerce", " E  COMMERCE "][i - 38] || "Networks"));
  t.mock.method(globalThis, "fetch", async (url,options) => {
    if (!url.includes(":runQuery")) return Response.json({documents:docs});
    const query = JSON.parse(options.body).structuredQuery;
    assert.equal(query.where.fieldFilter.field.fieldPath,"semester");
    return Response.json(docs.map(document=>({document})));
  });
  for (const [branch, total] of [["IT", 42], ["CSE", 38], ["ME", 0], ["ECE", 0]]) {
    const page = await (await request({ branch, paginated: true, summary: true })).json();
    assert.equal(page.stats.total, total);
    assert.equal(page.stats.semesters["Semester 6"] || 0, total);
    assert.equal(page.hasMore, total > 30);
    assert.equal(page.notes.length, Math.min(30, total));
    assert.ok([...page.notes, ...page.trending].every(n => n.branches.includes(branch)));
    const all = await (await request({ branch, semester: "Semester 6", limit: "all" })).json();
    assert.equal(all.length, total);
    if (branch === "CSE") assert.ok(all.every(n => n.subject === "Networks"));
  }
  assert.deepEqual(await (await request({ branch: "CSE", search: "commerce" })).json(), []);
  assert.equal((await (await request({})).json()).length, 30);
  assert.equal((await request({ branch: "unknown" })).status, 400);
});

test("a sparse branch continues through unrelated cursor batches", async t => {
  const docs = Array.from({ length: 140 }, (_, i) => doc(i, "Math", [i % 4 ? "IT" : "ME"])).reverse();
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (!options?.body) return Response.json({ documents: docs });
    const { structuredQuery: q } = JSON.parse(options.body);
    const [after] = q.startAt.values;
    return Response.json(docs.filter(d => d.fields.createdAt.stringValue < after.stringValue)
      .slice(0, q.limit).map(document => ({ document })));
  });
  let cursor = "";
  const ids = [];
  do {
    const res = await request({ branch: "ME", paginated: true, cursor, limit: 10 });
    assert.equal(res.status, 200);
    const page = await res.json();
    ids.push(...page.notes.map(note => note.id));
    assert.ok(ids.length <= 35);
    cursor = page.nextCursor;
  } while (cursor);
  assert.deepEqual(ids, docs.filter((_, i) => i % 4 === 3).map(d => d.name.split("/")[1]));
});

test("new notes store one deduplicated branch array and old uploads remain compatible", async t => {
  const writes = [];
  t.mock.method(globalThis, "fetch", async (_, options) => {
    const data = JSON.parse(options.body);
    writes.push(data);
    return Response.json({ name: "notes/n", ...data });
  });
  const codes = BRANCHES.map(([code]) => code);
  const save = branches => createNote({ subject: "E commerce", branches }, {}, user, env, "token");
  assert.deepEqual((await save([...codes, "IT"])).branches, codes);
  assert.deepEqual((await save()).branches, ["IT"]);
  for (const bad of [[], null, "IT", ["IT", "bad"]]) await assert.rejects(save(bad), { status: 400 });
  assert.equal(writes.length, 2);
});

test("edits respect ownership, preserve omitted assignments and update explicit choices", async t => {
  const patches = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (options?.method === "PATCH") patches.push(JSON.parse(options.body).fields);
    return Response.json(doc(7, "Systems", ["ECE", "ME"]));
  });
  assert.deepEqual((await getNoteById("7", env)).branches, ["ECE", "ME"]);
  const edit = (payload, uid = "owner") => updateNote("7", payload, uid, env, "token");
  await assert.rejects(edit({ branches: ["IT"] }, "other"), /only edit/);
  await assert.rejects(edit({ branches: [] }), { status: 400 });
  await edit({ title: "Updated" });
  await edit({ branches: ["IT", "CSE"] });
  assert.equal(patches.length, 2);
  assert.equal("branches" in patches[0], false);
  assert.deepEqual(patches[1].branches.arrayValue.values.map(v => v.stringValue), ["IT", "CSE"]);
});

test("branch preference survives a page revisit and leaves authentication keys alone", async t => {
  const storage = new Map([["notepilot_id_token", "unchanged"], ["notepilot_branch", "invalid"]]);
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value)
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  });
  const first = await import("../../js/modules/constants.js?first");
  assert.equal(first.getBranch(), "");
  first.rememberBranch("CSE");
  const revisit = await import("../../js/modules/constants.js?revisit");
  assert.equal(revisit.getBranch(), "CSE");
  revisit.rememberBranch("ME");
  assert.equal(storage.get("notepilot_branch"), "ME");
  assert.equal(storage.get("notepilot_id_token"), "unchanged");
});
