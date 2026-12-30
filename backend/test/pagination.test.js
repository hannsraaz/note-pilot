import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';

const env = { FIREBASE_PROJECT_ID: 'demo-test', FIREBASE_API_KEY: 'test-only' };
const prefix = 'projects/demo-test/databases/(default)/documents/notes/';
const id = i => String(i).padStart(4, '0');

function mockFirestore(t, count) {
  // Firestore's natural list order differs from chronological order. Give
  // every group of seven documents the same time to exercise cursor ties.
  const docs = Array.from({ length: count }, (_, i) => ({
    name: prefix + id(i),
    fields: {
      createdAt: { stringValue: new Date(1700000000000 + Math.floor(i / 7) * 1000).toISOString() },
      uploaderId: { stringValue: i % 2 ? 'alice' : 'bob' },
      title: { stringValue: i >= 100 ? 'Calculus' : 'History' },
      semester: { stringValue: 'Semester ' + (1 + i % 2) },
      category: { stringValue: i % 3 ? 'Exam' : 'Book' },
      likeCount: { integerValue: String(i) },
      downloadCount: { integerValue: '2' }
    }
  }));
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith('/notes')) {
      const start = Number(searchParams.get('pageToken') || 0);
      const end = start + Number(searchParams.get('pageSize'));
      return Response.json({ documents: docs.slice(start, end), nextPageToken: end < docs.length ? String(end) : undefined });
    }
    assert.ok(pathname.endsWith('/documents:runQuery'));
    const { structuredQuery: query } = JSON.parse(options.body);
    const filters = query.where?.compositeFilter?.filters || (query.where ? [query.where] : []);
    let rows = docs.filter(doc => filters.every(({ fieldFilter: f }) =>
      doc.fields[f.field.fieldPath]?.stringValue === f.value.stringValue));
    if (query.startAt) {
      assert.deepEqual(query.orderBy.map(o => [o.field.fieldPath, o.direction]),
        [['createdAt', 'DESCENDING'], ['__name__', 'DESCENDING']]);
      assert.equal(query.startAt.before, false);
      const [time, ref] = query.startAt.values;
      assert.ok(ref.referenceValue.startsWith(prefix));
      rows = rows.reverse().filter(doc => {
        const date = doc.fields.createdAt?.stringValue;
        return date < time.stringValue || (date === time.stringValue && doc.name < ref.referenceValue);
      }).slice(0, query.limit);
    }
    return Response.json(rows.map(document => ({ document })));
  });
  return docs;
}

async function get(path, params = {}) {
  const request = new Request('https://api.test' + path + '?' + new URLSearchParams(params));
  const response = await worker.fetch(request, env, {});
  assert.equal(response.status, 200);
  return response.json();
}

async function collect(path, params = {}) {
  const ids = [];
  let cursor = '';
  let first;
  do {
    const page = await get(path, { ...params, paginated: true, summary: !cursor, cursor });
    first ??= page;
    assert.equal(page.hasMore, Boolean(page.nextCursor));
    if (page.hasMore) assert.equal(page.notes.length, 30);
    else assert.equal(page.nextCursor, null);
    ids.push(...page.notes.map(n => n.id));
    assert.ok(ids.length <= 500, 'cursor must advance');
    cursor = page.nextCursor;
  } while (cursor);
  return { ids, first };
}

for (const count of [0, 1, 30, 31, 100, 101, 500]) {
  test('browse all ' + count + ' notes exactly once with tied timestamps', async t => {
    mockFirestore(t, count);
    const { ids, first } = await collect('/api/notes');
    assert.deepEqual(ids, Array.from({ length: count }, (_, i) => id(count - 1 - i)));
    assert.equal(first.stats.total, count);
    assert.equal(first.stats.downloads, count * 2);
    assert.deepEqual(first.trending.map(n => n.id), ids.slice(0, 5));
  });
}

test('substring search beyond 100 and combined semester/category filters', async t => {
  mockFirestore(t, 500);
  const { ids } = await collect('/api/notes', { search: 'LCul', semester: 'Semester 2', category: 'Exam' });
  assert.deepEqual(ids, Array.from({ length: 400 }, (_, i) => 499 - i)
    .filter(i => i % 2 && i % 3).map(id));
});

test('dashboard pages and totals include only the requested uploader', async t => {
  mockFirestore(t, 500);
  const { ids, first } = await collect('/api/users/alice/uploads');
  assert.deepEqual(ids, Array.from({ length: 250 }, (_, i) => id(499 - 2 * i)));
  assert.equal(first.stats.total, 250);
  assert.equal(first.stats.likes, 62500);
  assert.equal(first.stats.downloads, 500);
});

test('legacy arrays retain limits and rank matches outside the first 100', async t => {
  mockFirestore(t, 150);
  const trending = await get('/api/notes', { filter: 'trending', limit: 5 });
  assert.deepEqual(trending.map(n => n.id), ['0149', '0148', '0147', '0146', '0145']);
  const uploads = await get('/api/users/bob/uploads');
  assert.ok(Array.isArray(uploads));
  assert.equal(uploads.length, 30);
  assert.equal(uploads[0].id, '0148');
});

test('missing createdAt and native Firestore timestamps remain reachable', async t => {
  const docs = mockFirestore(t, 101);
  delete docs[0].fields.createdAt;
  docs[0].createTime = '2020-01-01T00:00:00Z';
  docs[1].fields.createdAt = { timestampValue: '2021-01-01T00:00:00Z' };
  const { ids } = await collect('/api/notes');
  assert.equal(ids.length, 101);
  assert.deepEqual(ids.slice(-2), ['0001', '0000']);
});

test('failed Firestore continuation never returns partial totals', async t => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async url => new URL(url).searchParams.has('pageToken')
    ? Response.json({}, { status: 503 }) : Response.json({ nextPageToken: 'next' }));
  const res = await worker.fetch(new Request('https://api.test/api/notes?paginated=true&summary=true'), env, {});
  assert.equal(res.status, 503);
});

function mockBookmarks(t, count) {
  const path = prefix.replace('/notes/', '/users/alice/savedNotes/');
  const docs = Array.from({ length: count }, (_, i) => ({
    name: path + id(i),
    fields: { noteId: { stringValue: id(i) }, createdAt: {
      stringValue: new Date(1700000000000 + Math.floor(i / 5) * 1000).toISOString()
    } }
  }));
  const state = { docs, missing: new Set(), batches: [], reads: 0 };
  const note = name => ({ name, fields: { title: { stringValue: 'Physics' } } });
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const { pathname } = new URL(url);
    const body = options.body && JSON.parse(options.body);
    if (pathname.endsWith('accounts:lookup')) {
      if (body.idToken === 'expired') return Response.json({}, { status: 400 });
      return Response.json({ users: [{ localId: body.idToken }] });
    }
    state.reads++;
    if (pathname.endsWith('/savedNotes')) return Response.json({ documents: docs });
    if (pathname.includes('/documents/notes/')) return Response.json(note(pathname.slice(4)));
    assert.equal(options.headers.get('authorization'), 'Bearer alice');
    if (pathname.endsWith('/users/alice:runAggregationQuery')) {
      const { structuredQuery } = body.structuredAggregationQuery;
      assert.equal(structuredQuery.from[0].collectionId, 'savedNotes');
      const total = structuredQuery.where ? docs.filter(d => d.fields.createdAt?.stringValue).length : docs.length;
      return Response.json([{ result: { aggregateFields: { total: { integerValue: String(total) } } } }]);
    }
    if (pathname.endsWith('/users/alice:runQuery')) {
      const q = body.structuredQuery;
      assert.equal(q.from[0].collectionId, 'savedNotes');
      let rows = docs.slice();
      if (q.orderBy) {
        assert.deepEqual(q.orderBy.map(o => [o.field.fieldPath, o.direction]),
          [['createdAt', 'DESCENDING'], ['__name__', 'DESCENDING']]);
        assert.ok(q.limit <= 31);
        rows.reverse();
        if (q.startAt) {
          const [time, ref] = q.startAt.values;
          assert.equal(q.startAt.before, false);
          assert.ok(ref.referenceValue.startsWith(path));
          rows = rows.filter(d => d.fields.createdAt.stringValue < time.stringValue ||
            (d.fields.createdAt.stringValue === time.stringValue && d.name < ref.referenceValue));
        }
        rows = rows.slice(0, q.limit);
      }
      return Response.json(rows.map(document => ({ document })));
    }
    assert.ok(pathname.endsWith('/documents:batchGet'));
    state.batches.push(body.documents.length);
    if (state.fail) return Response.json({}, { status: 503 });
    return Response.json(body.documents.reverse().map(name => {
      assert.ok(name.startsWith(prefix));
      return state.missing.has(name.slice(prefix.length)) ? { missing: name } : { found: note(name) };
    }));
  });
  return state;
}

test("native bookmark IDs skip all parent-note reads and still enforce ownership", async t => {
  const state = mockBookmarks(t, 35);
  const read = token => worker.fetch(new Request("https://api.test/api/users/alice/saved?paginated=true&idsOnly=true", {
    headers:{Authorization:"Bearer " + token}
  }), env, {});
  assert.equal((await read("bob")).status,401);
  const page = await (await read("alice")).json();
  assert.equal(page.notes.length,30);
  assert.ok(page.hasMore && page.nextCursor);
  assert.deepEqual(Object.keys(page.notes[0]),["id"]);
  assert.deepEqual(state.batches,[]);
});

function savedRequest(cursor = '', token = 'alice', paginated = true) {
  const params = new URLSearchParams({ cursor, paginated });
  return worker.fetch(new Request('https://api.test/api/users/alice/saved?' + params, {
    headers: { Authorization: 'Bearer ' + token, 'CF-Connecting-IP': '192.0.2.10' }
  }), env, {});
}

for (const count of [0, 30, 31, 100, 101, 500]) {
  test('saved notes paginate ' + count + ' tied bookmarks in order despite unordered batch reads', async t => {
    const state = mockBookmarks(t, count);
    let cursor = '';
    const ids = [];
    do {
      const response = await savedRequest(cursor);
      assert.equal(response.status, 200);
      const page = await response.json();
      if (!cursor) assert.equal(page.stats.total, count);
      assert.equal(page.notes.length, Math.min(30, count - ids.length));
      ids.push(...page.notes.map(n => n.id));
      assert.equal(page.hasMore, ids.length < count);
      assert.equal(Boolean(page.nextCursor), page.hasMore);
      cursor = page.nextCursor;
    } while (cursor);
    assert.deepEqual(ids, Array.from({ length: count }, (_, i) => id(count - 1 - i)));
    assert.equal(state.batches.length, Math.ceil(count / 30));
  });
}

test('saved bookmarks preserve the legacy array and include older undated records', async t => {
  const state = mockBookmarks(t, 31);
  delete state.docs[0].fields.createdAt;
  state.docs[0].createTime = '2019-01-01T00:00:00Z';
  const legacy = await (await savedRequest('', 'alice', false)).json();
  assert.equal(legacy.length, 31);
  const page = await (await savedRequest()).json();
  const last = await (await savedRequest(page.nextCursor)).json();
  assert.deepEqual(last.notes.map(n => n.id), ['0000']);
});

test('saved continuation authenticates again and rejects wrong owner or expired token before reads', async t => {
  const state = mockBookmarks(t, 31);
  const { nextCursor } = await (await savedRequest()).json();
  const before = state.reads;
  for (const token of ['bob', 'expired', '']) assert.equal((await savedRequest(nextCursor, token)).status, 401);
  assert.equal(state.reads, before);
});

test('deleted originals do not strand later pages, including after removal of the cursor bookmark', async t => {
  const state = mockBookmarks(t, 181);
  for (let i = 31; i < 181; i++) state.missing.add(id(i));
  const first = await (await savedRequest()).json();
  assert.equal(first.stats.total, 181);
  assert.equal(first.notes.length, 0);
  assert.ok(first.nextCursor);
  const next = await (await savedRequest(first.nextCursor)).json();
  assert.equal(next.notes.length, 30);
  state.docs.splice(1, 1);
  const last = await (await savedRequest(next.nextCursor)).json();
  assert.deepEqual(last.notes.map(n => n.id), ['0000']);
});

test('saved note service failures allow retry without skipping a page', async t => {
  t.mock.method(console, 'error', () => {});
  const state = mockBookmarks(t, 31);
  const first = await (await savedRequest()).json();
  state.fail = true;
  assert.equal((await savedRequest(first.nextCursor)).status, 503);
  state.fail = false;
  const last = await (await savedRequest(first.nextCursor)).json();
  assert.deepEqual(last.notes.map(n => n.id), ['0000']);
});

const thread = '/api/notes/n/comments';
const commentsPath = prefix + 'n/comments/';

function mockComments(t, count) {
  const docs = Array.from({ length: count }, (_, i) => ({
    name: commentsPath + id(i),
    fields: {
      createdAt: { stringValue: new Date(1700000000000 + Math.floor(i / 7) * 1000).toISOString() },
      text: { stringValue: 'Comment ' + i }, userId: { stringValue: 'alice' },
      userEmail: { stringValue: 'alice@example.test' }
    }
  }));
  const state = { docs, requests: [], fail: false };
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const { pathname, searchParams } = new URL(url);
    const method = options.method || 'GET';
    state.requests.push([method, pathname]);
    if (pathname.endsWith('accounts:lookup')) {
      return Response.json({ users: [{ localId: JSON.parse(options.body).idToken }] });
    }
    if (pathname.endsWith(':commit')) {
      assert.ok(JSON.parse(options.body).writes[0].delete.endsWith('/comments/0000'));
      return Response.json({writeResults:[{}, {updateTime:'v2'}]});
    }
    if (method === 'DELETE' || method === 'PATCH') return Response.json({});
    if (pathname.endsWith('/notes/n')) {
      return Response.json({ updateTime:'v1', name: prefix + 'n', fields: { uploaderId: { stringValue: 'owner' } } });
    }
    if (pathname.endsWith('/comments/0000')) return Response.json(docs[0]);
    if (pathname.endsWith('/comments')) {
      assert.equal(searchParams.get('pageSize'), '100');
      return Response.json({ documents: docs.slice(0, 100), nextPageToken: 'unused' });
    }
    assert.equal(method, 'POST');
    const body = JSON.parse(options.body);
    if (pathname.endsWith('/notes/n:runAggregationQuery')) {
      const { structuredQuery } = body.structuredAggregationQuery;
      assert.equal(structuredQuery.from[0].collectionId, 'comments');
      const total = structuredQuery.where ? docs.filter(d => d.fields.createdAt?.stringValue).length : docs.length;
      return Response.json([{ result: { aggregateFields: { total: { integerValue: String(total) } } } }]);
    }
    assert.ok(pathname.endsWith('/notes/n:runQuery'));
    if (state.fail) return Response.json({}, { status: 503 });
    const q = body.structuredQuery;
    assert.equal(q.from[0].collectionId, 'comments');
    assert.ok(!q.select.fields.some(field => field.fieldPath === 'userEmail'));
    let rows = docs.slice();
    if (q.orderBy) {
      assert.deepEqual(q.orderBy.map(o => [o.field.fieldPath, o.direction]),
        [['createdAt', 'DESCENDING'], ['__name__', 'DESCENDING']]);
      assert.ok(q.limit <= 21);
      rows.reverse();
      if (q.startAt) {
        const [date, ref] = q.startAt.values;
        assert.equal(q.startAt.before, false);
        assert.ok(ref.referenceValue.startsWith(commentsPath));
        rows = rows.filter(d => d.fields.createdAt.stringValue < date.stringValue ||
          (d.fields.createdAt.stringValue === date.stringValue && d.name < ref.referenceValue));
      }
      rows = rows.slice(0, q.limit);
    }
    return Response.json(rows.map(document => ({ document })));
  });
  return state;
}

function commentRequest(cursor = '') {
  const params = new URLSearchParams({ paginated: 'true', cursor });
  return worker.fetch(new Request('https://api.test' + thread + '?' + params, {
    headers: { 'CF-Connecting-IP': '192.0.2.20' }
  }), env, {});
}

for (const count of [0, 20, 21, 100, 101, 500]) {
  test('anonymous reader sees all ' + count + ' comments newest first with timestamp ties', async t => {
    mockComments(t, count);
    const ids = [];
    let cursor = '';
    do {
      const res = await commentRequest(cursor);
      assert.equal(res.status, 200);
      const page = await res.json();
      assert.equal(page.comments.length, Math.min(20, count - ids.length));
      assert.ok(page.comments.every(c => !('userEmail' in c)));
      ids.push(...page.comments.map(c => c.id));
      assert.equal(page.hasMore, ids.length < count);
      assert.equal(Boolean(page.nextCursor), page.hasMore);
      cursor = page.nextCursor;
    } while (cursor);
    assert.deepEqual(ids, Array.from({ length: count }, (_, i) => id(count - 1 - i)));
  });
}

test('legacy dates remain visible and the cursor survives removal of its comment', async t => {
  const { docs } = mockComments(t, 22);
  docs[0].createTime = '2020-01-01T00:00:00Z';
  delete docs[0].fields.createdAt;
  docs[1].fields.createdAt = { timestampValue: '2021-01-01T00:00:00Z' };
  const first = await (await commentRequest()).json();
  docs.splice(2, 1);
  const last = await (await commentRequest(first.nextCursor)).json();
  assert.deepEqual(last.comments.map(c => c.id), ['0001', '0000']);
});

test('legacy comments still return arrays and parent cleanup never invokes the page query', async t => {
  const { requests } = mockComments(t, 1);
  const legacy = await get(thread);
  assert.ok(Array.isArray(legacy));
  assert.equal(legacy[0].userEmail, '');
  const response = await worker.fetch(new Request('https://api.test/api/notes/n', {
    method: 'DELETE', headers: { Authorization: 'Bearer owner' }
  }), env, {});
  assert.equal(response.status, 200);
  assert.equal(requests.filter(([, path]) => path.endsWith('/comments')).length, 2);
  assert.ok(!requests.some(([, path]) => path.includes(':run')));
  assert.ok(requests.some(([method, path]) => method === 'POST' && path.endsWith(':commit')));
});

test('unrelated user cannot delete a comment and guests cannot post or delete', async t => {
  t.mock.method(console, 'error', () => {});
  const { requests } = mockComments(t, 1);
  for (const [method, path, headers] of [
    ['POST', thread, {}], ['DELETE', thread + '/0000', {}],
    ['DELETE', thread + '/0000', { Authorization: 'Bearer other' }]
  ]) {
    const response = await worker.fetch(new Request('https://api.test' + path, { method, headers }), env, {});
    assert.ok(response.status >= 400);
  }
  assert.ok(!requests.some(([method]) => method === 'DELETE' || method === 'PATCH'));
});

test('comment read failures return a retryable error without a false end of results', async t => {
  t.mock.method(console, 'error', () => {});
  const state = mockComments(t, 21);
  const { nextCursor } = await (await commentRequest()).json();
  state.fail = true;
  assert.equal((await commentRequest(nextCursor)).status, 503);
  state.fail = false;
  const last = await (await commentRequest(nextCursor)).json();
  assert.deepEqual(last.comments.map(c => c.id), ['0000']);
});

test('comment pager keeps loaded pages across retry, posting and deleting', async t => {
  await browserPager(t, 'alice');
  const { createCommentPager, addCommentToNote, deleteCommentFromNote } = await import('../../js/modules/notes.js');
  let fail = true;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { searchParams } = new URL(url);
    if (options.method === 'POST') return Response.json({ id: 'new', text: 'Thanks' }, { status: 201 });
    if (options.method === 'DELETE') return Response.json({ success: true });
    if (!searchParams.has('cursor')) return Response.json({ comments: [{ id: 'a' }], nextCursor: 'x+', hasMore: true });
    assert.equal(searchParams.get('cursor'), 'x+');
    if (fail) return Response.json({}, { status: 503 });
    return Response.json({ comments: [{ id: 'a' }, { id: 'b' }], hasMore: false, nextCursor: null });
  });
  let visible, state;
  const pager = createCommentPager('n', (comments, flags) => {
    visible = comments.map(c => c.id);
    state = flags;
  });
  await pager.load();
  await pager.load();
  assert.deepEqual(visible, ['a']);
  assert.ok(state.failed);
  fail = false;
  await pager.load();
  pager.prepend(await addCommentToNote('n', { uid: 'alice' }, 'Thanks'));
  assert.deepEqual(visible, ['new', 'a', 'b']);
  await deleteCommentFromNote('n', 'b', 'alice');
  pager.remove('b');
  assert.deepEqual(visible, ['new', 'a']);
  assert.ok(state.finished);
});

async function browserPager(t, token = null) {
  for (const [name, value] of Object.entries({
    window: { APP_CONFIG: { apiUrl: 'https://notepilot.test' } },
    localStorage: { getItem: key => key === 'notepilot_id_token' ? token : null }
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }
  const { createNotePager } = await import('../../js/modules/notes.js');
  return createNotePager;
}

test('removing a page-two bookmark retains both grids and continues from the saved cursor', async t => {
  const createNotePager = await browserPager(t, 'alice');
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname, searchParams } = new URL(url);
    assert.equal(options.headers.Authorization, 'Bearer alice');
    const saved = pathname.endsWith('/saved');
    const offset = Number(searchParams.get('cursor') || 0);
    const notes = Array.from({ length: offset === 60 ? 1 : 30 }, (_, i) => ({ id: id(i + offset) }));
    return Response.json({
      notes, stats: !offset ? { total: saved ? 61 : 30 } : undefined,
      hasMore: saved && offset < 60, nextCursor: String(offset + 30)
    });
  });
  const button = () => ({ previousElementSibling: {}, addEventListener(event, fn) { this.click = fn; } });
  const savedButton = button();
  let visible, total, uploads;
  const saved = createNotePager(savedButton, (notes, page) => {
    visible = notes;
    if (page.stats) total = page.stats.total;
  });
  const uploaded = createNotePager(button(), notes => { uploads = notes; });
  await uploaded('/api/users/alice/uploads');
  await saved('/api/users/alice/saved', { summary: 'true' }, { requiresAuth: true });
  await savedButton.click();
  assert.equal(visible.length, 60);
  saved.remove(id(59));
  assert.equal(total, 60);
  assert.equal(visible.length, 59);
  await savedButton.click();
  assert.equal(visible.length, 60);
  assert.equal(visible.at(-1).id, id(60));
  assert.ok(!visible.some(n => n.id === id(59)));
  assert.equal(savedButton.hidden, true);
  assert.equal(uploads.length, 30);
});

test('new searches supersede slow results and retry preserves the cursor and visible IDs', async t => {
  const createNotePager = await browserPager(t);
  let finishSlow;
  const queries = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const params = new URL(url).searchParams;
    queries.push(params);
    if (params.get('search') === 'slow') return new Promise(resolve => { finishSlow = resolve; });
    if (!params.has('cursor')) return Response.json({ notes: [{ id: 'a' }], hasMore: true, nextCursor: 'cursor+1' });
    if (queries.length === 3) return Response.json({ error: 'Offline' }, { status: 503 });
    return Response.json({ notes: [{ id: 'a' }, { id: 'b' }], hasMore: false, nextCursor: null });
  });
  const button = {
    previousElementSibling: {},
    addEventListener(event, handler) { this.click = handler; }
  };
  const renders = [];
  const start = createNotePager(button, notes => renders.push(notes.map(n => n.id)));
  const slow = start('/api/notes', { search: 'slow' });
  await start('/api/notes', { search: 'fast' });
  finishSlow(Response.json({ notes: [{ id: 'stale' }] }));
  await slow;
  assert.equal(button.hidden, false);
  await button.click();
  assert.equal(button.textContent, 'Retry');
  assert.deepEqual(renders, [['a']]);
  await button.click();
  assert.equal(queries[3].get('cursor'), 'cursor+1');
  assert.equal(queries[3].get('search'), 'fast');
  assert.deepEqual(renders, [['a'], ['a', 'b']]);
  assert.equal(button.hidden, true);
});
