import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { getNoteFileLinks } from '../../js/modules/utils.js';

const origin = 'https://notepilot.test';
const env = { FIREBASE_API_KEY: 'fake', FIREBASE_PROJECT_ID: 'demo-test', ALLOWED_ORIGIN: origin };
const user = { localId: 'student', email: 'student@example.test', displayName: 'Sam' };
const lookup = ['POST accounts:lookup', { users: [user] }];
const note = { updateTime:'v1', name: 'notes/n', fields: { uploaderId: { stringValue: 'student' }, title: { stringValue: 'Math' } } };
const readNote = ['GET notes/n', note];
const commit = 'POST projects/demo-test/databases/(default)/documents:commit';
const counter = [commit, {writeResults:[{}, {updateTime:'v2'}]}];
const readComment = ['GET notes/n/comments/c', {updateTime:'v1', fields:{userId:{stringValue:'student'}}}];
const links = {
  fileUrl: 'https://drive.google.com/file/d/example/view',
  downloadUrl: 'https://drive.google.com/uc?export=download&id=example',
  previewUrl: 'https://drive.google.com/file/d/example/preview'
};

// Route browser calls through the real Worker. Only Firebase responses are scripted.
async function setup(t, ...steps) {
  const storage = new Map();
  const requests = [];
  const routes = [];
  const responses = [];
  for (const [key, value] of Object.entries({
    window: { APP_CONFIG: { apiUrl: origin } },
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key)
    }
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const request = new Request(url, options);
    const { origin: host, pathname } = new URL(request.url);
    if (host === origin) {
      const response = await worker.fetch(request, env, {});
      responses.push(response.clone());
      return response;
    }
    const path = pathname.replace(/^.*\/documents\/|^\/v1\//, '');
    requests.push(request);
    routes.push(request.method + ' ' + path);
    const step = steps[requests.length - 1];
    if (!step || step[0] !== routes.at(-1)) {
      throw new Error('Unexpected request: ' + request.url);
    }
    const [, body, status = 200] = step;
    return Response.json(typeof body === 'function' ? await body(request) : body, { status });
  });
  // Check even requests whose errors the application handles internally.
  t.after(() => assert.deepEqual(routes, steps.map(([route]) => route)));
  const api = await import('../../js/modules/api.js');
  const notes = await import('../../js/modules/notes.js');
  return { api, notes, requests, responses };
}

for (const [route, firebase, credentials] of [
  ['login', 'signInWithPassword', { email: user.email, password: 'test-password' }],
  ['google', 'signInWithIdp', { accessToken: 'google-token' }]
]) {
  test(route + ' returns the user and session fields used by the browser', async t => {
    const { api, requests } = await setup(t,
      ['POST accounts:' + firebase, { ...user, idToken: 'id', refreshToken: 'refresh' }],
      ['GET users/student', { fields: {} }], ['PATCH users/student', {}]);
    const result = await api.apiRequest('/api/auth/' + route, { method: 'POST', body: credentials });
    assert.equal(result.token, 'id');
    assert.equal(result.refreshToken, 'refresh');
    assert.equal(result.user.uid, user.localId);
    assert.equal(result.user.email, user.email);
    assert.equal(result.user.displayName, user.displayName);
    const body = await requests[0].json();
    if (route === 'login') {
      assert.equal(body.email, credentials.email);
      assert.equal(body.password, credentials.password);
    } else assert.equal(body.postBody, 'access_token=google-token&providerId=google.com');
  });
}

test('expired session refreshes once, retries /me and retains the user', async t => {
  const { api, requests } = await setup(t, ['POST accounts:lookup', {}, 400],
    ['POST token', { id_token: 'new', refresh_token: 'rotated', user_id: 'student' }], lookup);
  api.setStoredSession('expired', 'original', { uid: 'student' });
  assert.equal((await api.apiRequest('/api/auth/me')).user.uid, 'student');
  assert.equal((await requests[0].json()).idToken, 'expired');
  assert.equal(new URLSearchParams(await requests[1].text()).get('refresh_token'), 'original');
  assert.equal((await requests[2].json()).idToken, 'new');
  assert.equal(api.getStoredToken(), 'new');
  assert.equal(api.getStoredRefreshToken(), 'rotated');
  assert.equal(api.getStoredUser().uid, 'student');
});

test('creating a note preserves Drive metadata and returns a usable note ID', async t => {
  const { api, notes, requests, responses } = await setup(t, lookup,
    ['POST notes', async request => ({ name: 'notes/n', ...await request.json() })]);
  api.setStoredSession('id');
  const id = await notes.createNoteRecord({ title: 'Math', tags: 'exam' },
    { ...links, storageProvider: 'google-drive', storagePath: 'example' });
  assert.equal(id, 'n');
  assert.equal(requests[1].headers.get('Authorization'), 'Bearer id');
  assert.equal(responses[0].status, 201);
  const created = await responses[0].json();
  assert.equal(created.uploaderId, 'student');
  assert.equal(created.storagePath, 'example');
  assert.equal(created.title, 'Math');
  assert.equal(getNoteFileLinks(created).previewUrl, links.previewUrl);
});

test('public browsing returns an array and a single note opens by ID', async t => {
  const { notes } = await setup(t, ['GET notes', { documents: [note] }], readNote);
  const list = await notes.fetchBrowseNotes();
  assert.deepEqual(list.map(item => item.id), ['n']);
  assert.equal((await notes.fetchNoteById(list[0].id)).title, 'Math');
});

test('non-owner note deletion is rejected before any writes', async t => {
  t.mock.method(console, 'error', () => {}); // Expected Worker rejection.
  const { api, notes } = await setup(t, ['POST accounts:lookup', { users: [{ localId: 'other' }] }], readNote);
  api.setStoredSession('other-id');
  await assert.rejects(notes.deleteNoteRecord('n'), error => error.status >= 400);
});

const published = { id: 'n', storagePath: 'pdf-n', storageProvider: 'google-drive' };
const noComments = ['GET notes/n/comments', {}];
const removeNote = ['DELETE notes/n', {}];
const removePdf = 'DELETE /drive/v3/files/pdf-n';

async function deletionSetup(t, steps, driveAccess = true) {
  t.mock.method(console, 'error', () => {});
  const context = await setup(t, ...steps);
  context.api.setStoredSession('id');
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const values = new Map();
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true, value: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key)
    }
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous);
    else delete globalThis.sessionStorage;
  });
  const storage = await import('../../js/modules/storage.js');
  if (driveAccess) storage.setGoogleDriveToken('drive-test');
  return { ...context, remove: (record = published) => storage.deletePublishedNote(record) };
}

test('confirmed Firestore deletion precedes the matching Drive DELETE and keeps the success response', async t => {
  const { remove, responses, requests } = await deletionSetup(t, [
    lookup, readNote, noComments, removeNote, [removePdf, {}]
  ]);
  assert.equal(await remove(), null);
  assert.equal(responses[0].status, 200);
  assert.deepEqual(await responses[0].json(), { success: true });
  assert.equal(requests[3].headers.get('Authorization'), 'Bearer id');
  assert.equal(requests[4].headers.get('Authorization'), 'Bearer drive-test');
});

const commentList = ['GET notes/n/comments', { documents: [{ name: 'notes/n/comments/c', fields: {} }] }];
for (const [scenario, steps, status] of [
  ['expired session', [['POST accounts:lookup', {}, 400]], 401],
  ['another uploader', [['POST accounts:lookup', { users: [{ localId: 'other' }] }], readNote], 403],
  ['missing note', [lookup, ['GET notes/n', {}, 404]], 404],
  ['failed note read', [lookup, ['GET notes/n', {}, 503]], 503],
  ['missing ownership data', [lookup, ['GET notes/n', {}]], 503],
  ['failed comment list', [lookup, readNote, ['GET notes/n/comments', {}, 503]], 503],
  ['failed comment removal', [lookup, readNote, commentList, readNote, readComment, [commit, {}, 403], readNote], 503],
  ['failed counter update', [lookup, readNote, commentList, readNote, readComment, [commit, {}, 503]], 503],
  ['failed parent deletion', [lookup, readNote, noComments, ['DELETE notes/n', {}, 503]], 502]
]) {
  test(scenario + ' stops the deletion sequence before Drive', async t => {
    const { remove, responses } = await deletionSetup(t, steps);
    await assert.rejects(remove(), error => error.status === status);
    const result = await responses[0].json();
    assert.ok(result.error);
    assert.equal(result.success, undefined);
  });
}

test('an ambiguous HTTP 200 never authorizes PDF deletion', async t => {
  const { remove } = await deletionSetup(t, []);
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  await assert.rejects(remove(), /not confirmed/);
  assert.equal(mock.mock.callCount(), 1);
});

test('missing Drive authorization reports partial success without a Drive request', async t => {
  const { remove } = await deletionSetup(t, [lookup, readNote, noComments, removeNote], false);
  assert.match(await remove(), /Drive access was unavailable/);
});

for (const [status, message] of [[403, /HTTP 403/], [404, /verify access/], [503, /HTTP 503/]]) {
  test('Drive ' + status + ' reports unconfirmed PDF removal after the note is gone', async t => {
    const { remove, responses } = await deletionSetup(t, [
      lookup, readNote, noComments, removeNote, [removePdf, {}, status]
    ]);
    assert.match(await remove(), message);
    assert.deepEqual(await responses[0].json(), { success: true });
  });
}

test('a lost Drive response is reported separately from note deletion', async t => {
  const { remove } = await deletionSetup(t, [
    lookup, readNote, noComments, removeNote, [removePdf, () => { throw new Error('offline'); }]
  ]);
  assert.match(await remove(), /Could not confirm PDF removal/);
});

for (const [field, collection, action] of [
  ['liked', 'likedNotes', 'like'], ['saved', 'savedNotes', 'save']
]) {
  for (const legacy of [false, true]) {
    test(field + (legacy ? ' legacy toggle' : ' explicit state') + ' turns on and off', async t => {
      const path = 'users/student/' + collection + '/n';
      const { api, notes, responses } = await setup(t,
        lookup, readNote, ['GET ' + path, {}, 404], counter,
        lookup, readNote, ['GET ' + path, {updateTime:'v1'}], counter);
      api.setStoredSession('id');
      for (const state of [true, false]) {
        const result = legacy
          ? await api.apiRequest('/api/notes/n/' + action, { method: 'POST', requiresAuth: true })
          : await notes.setInteraction('n', field, state);
        assert.equal(result[field], state);
        assert.equal((await responses.at(-1).json())[field], state);
      }
    });
  }
}

test('comment author can post, read and delete a comment', async t => {
  const comment = { name: 'notes/n/comments/c', fields: {
    text: { stringValue: 'Thanks' }, userId: { stringValue: 'student' }
  } };
  const { api, notes, requests, responses } = await setup(t,
    lookup, readNote, ['GET notes/n/comments/fixture-comment-01', {}, 404], counter,
    ['GET notes/n/comments', { documents: [comment] }],
    lookup, readNote, readComment, counter);
  api.setStoredSession('id');
  await notes.addCommentToNote('n', 'Thanks', 'fixture-comment-01');
  assert.equal((await requests[3].json()).writes[0].update.fields.text.stringValue, 'Thanks');
  assert.equal(responses[0].status, 201);
  const comments = await api.apiRequest('/api/notes/n/comments');
  assert.deepEqual(comments.map(c => c.text), ['Thanks']);
  await notes.deleteCommentFromNote('n', comments[0].id);
  assert.equal((await responses.at(-1).json()).success, true);
});

test('legacy Drive links still open, download and preview like current ones', () => {
  const legacy = getNoteFileLinks({ driveFileId: 'example', driveViewUrl: links.fileUrl,
    driveDownloadUrl: links.downloadUrl, drivePreviewUrl: links.previewUrl });
  assert.deepEqual(legacy, { provider: 'google-drive', openUrl: links.fileUrl,
    downloadUrl: links.downloadUrl, previewUrl: links.previewUrl });
  assert.deepEqual(getNoteFileLinks({ storageProvider: 'google-drive', ...links }), legacy);
});

test('Drive links accept file URLs only and leave the original PDF intact on note removal', async t => {
  const { driveId, driveMetadata } = await import('../../js/modules/drive-link.js');
  const id = 'example_12345';
  for (const url of [
    'https://drive.google.com/file/d/example_12345/view?usp=sharing',
    'https://drive.google.com/open?id=example_12345',
    'https://drive.google.com/uc?export=download&id=example_12345'
  ]) assert.equal(driveId(url), id);
  for (const url of [
    'https://drive.google.com.example.org/file/d/example_12345/view',
    'https://drive.google.com/drive/folders/example_12345',
    'https://drive.google.com/open?id=bad', 'not a link'
  ]) assert.equal(driveId(url), null);
  const meta = driveMetadata(id, 'Algebra');
  assert.equal(meta.downloadUrl, 'https://drive.google.com/uc?export=download&id=example_12345');
  const { remove, requests } = await deletionSetup(t, [lookup, readNote, noComments, removeNote]);
  assert.equal(await remove({ id: 'n', ...meta }), null);
  assert.equal(requests.length, 4);
});
