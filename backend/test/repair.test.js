import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import worker from '../src/index.js';
import { getCorsHeaders, handleOptions } from '../src/cors.js';
import { signInWithGoogle, syncUserProfile } from '../src/firebase.js';

const env = { FIREBASE_API_KEY: 'test-only', ALLOWED_ORIGIN: 'https://hannsraaz.github.io' };
test('concurrent failed refresh settles all requests', async () => {
  const original = globalThis.fetch;
  const values = new Map([['notepilot_id_token','expired'],['notepilot_refresh_token','invalid']]);
  globalThis.localStorage = {getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
  const source = (await readFile(new URL('../../js/modules/api.js', import.meta.url),'utf8')).replace('import { config } from "./config.js";', 'const config = {apiUrl:"https://api.test"};');
  const api = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  let refreshes = 0;
  globalThis.fetch = async (url) => {
    if(url.endsWith('/refresh')) { refreshes++; await new Promise(resolve=>setTimeout(resolve,20)); }
    return Response.json({error:'Expired'}, {status:401});
  };
  try {
    const results = await Promise.race([
      Promise.allSettled([api.apiRequest('/api/auth/me'),api.apiRequest('/api/notes/a/like',{method:'POST'})]),
      new Promise((_,reject)=>setTimeout(()=>reject(new Error('Requests hung')),500))
    ]);
    assert.equal(refreshes,1);
    assert.ok(results.every(result=>result.status==='rejected'));
  } finally { globalThis.fetch=original; delete globalThis.localStorage; }
});
test('CORS only allows configured origins and responses are not cached', () => {
  const hostile = new Request('https://api.test', { headers: { Origin: 'https://other.github.io' } });
  assert.equal(getCorsHeaders(hostile, env)['Access-Control-Allow-Origin'], undefined);
  assert.equal(handleOptions(hostile, env).status, 403);
  const allowed = new Request('https://api.test', { headers: { Origin: env.ALLOWED_ORIGIN } });
  assert.equal(handleOptions(allowed, env).status, 204);
  assert.equal(getCorsHeaders(allowed, env)['Access-Control-Allow-Origin'], env.ALLOWED_ORIGIN);
});
test('expired session returns 401 so clients can refresh', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => Response.json({error: {message:'INVALID_ID_TOKEN'}}, {status:400});
  try {
    const response = await worker.fetch(new Request('https://api.test/api/auth/me', {headers:{Authorization:'Bearer expired'}}), env, {});
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  } finally { globalThis.fetch = original; }
});
test('explicit Google access tokens do not depend on their prefix', async () => {
  const original = globalThis.fetch;
  let body;
  globalThis.fetch = async (_url, options) => {
    body = JSON.parse(options.body);
    return Response.json({error:{message:'test rejection'}}, {status:400});
  };
  try {
    await assert.rejects(signInWithGoogle('opaque-token', env.ALLOWED_ORIGIN, env, 'access_token'));
    assert.equal(body.postBody, 'access_token=opaque-token&providerId=google.com');
    assert.equal(body.requestUri, env.ALLOWED_ORIGIN);
  } finally { globalThis.fetch = original; }
});
test('profile sync uses field masks to preserve unrelated data', async () => {
  const original = globalThis.fetch;
  let patch;
  globalThis.fetch = async (url, options) => {
    if (options.method === 'PATCH') { patch = new URL(url); return Response.json({}); }
    return Response.json({fields:{createdAt:{stringValue:'original'},preferences:{stringValue:'preserve'}}});
  };
  try {
    assert.equal(await syncUserProfile('test-user', {displayName:'Test'}, env, 'token'), true);
    assert.ok(patch.searchParams.getAll('updateMask.fieldPaths').includes('displayName'));
    assert.ok(!patch.searchParams.getAll('updateMask.fieldPaths').includes('preferences'));
  } finally { globalThis.fetch = original; }
});

test('a complete semester includes older notes across Firestore pages and excludes other semesters', async (t) => {
  const document = (i, semester) => ({
    name: 'notes/' + i,
    fields: { semester: { stringValue: semester }, subject: { stringValue: 'Math' } }
  });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.includes(":runQuery")) {
      const filter = JSON.parse(options.body).structuredQuery.where.fieldFilter;
      assert.equal(filter.field.fieldPath, "semester");
      assert.equal(filter.value.stringValue, "Semester 8");
      return Response.json(Array.from({length:101}, (_,i)=>({document:document(i,"Semester 8")})));
    }
    const token = new URL(url).searchParams.get('pageToken');
    if (token) {
      assert.equal(token, 'next+/=');
      return Response.json({ documents: [document(100, 'Semester 8'), document(101, 'Semester 7')] });
    }
    return Response.json({
      documents: Array.from({length: 100}, (_, i) => document(i, 'Semester 8')),
      nextPageToken: 'next+/='
    });
  });
  const read = async query => {
    const response = await worker.fetch(new Request('https://api.test/api/notes?' + query), env, {});
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.equal((await read('limit=102')).length,102);
  const notes = await read('semester=Semester+8&limit=all');
  assert.equal(notes.length, 101);
  assert.ok(notes.some(note => note.id === '100'));
  assert.ok(notes.every(note => note.semester === 'Semester 8'));
  assert.equal((await read('semester=Semester+8')).length, 30);
});

test('native PDF storage validates auth, PDF header, and serves public bytes', async (t) => {
  const store = new Map();
  const mockEnv = {
    ...env,
    PDF_STORE: {
      idFromName: name => name,
      get: name => ({
        async fetch(url, options) {
          const path = new URL(url).pathname;
          if (options.method === 'PUT' && path === '/store') {
            const bytes = new Uint8Array(options.body);
            store.set(name, {
              bytes,
              fileName: options.headers['X-File-Name'],
              uploaderId: options.headers['X-Uploader-Id']
            });
            return Response.json({ id: name, fileSize: bytes.byteLength }, { status: 201 });
          }
          if (options.method === 'GET' && path === '/file') {
            const item = store.get(name);
            if (!item) return Response.json({ error: 'Not found' }, { status: 404 });
            return new Response(item.bytes, {
              status: 200,
              headers: { 'Content-Type': 'application/pdf', 'X-Content-Type-Options': 'nosniff' }
            });
          }
          if (options.method === 'DELETE' && path === '/file') {
            const item = store.get(name);
            if (!item) return Response.json({ deleted: false }, { status: 404 });
            if (item.uploaderId !== options.headers['X-Uploader-Id']) {
              return Response.json({ error: 'Forbidden' }, { status: 403 });
            }
            store.delete(name);
            return Response.json({ deleted: true }, { status: 200 });
          }
          return Response.json({ error: 'Not found' }, { status: 404 });
        }
      })
    }
  };

  let rejectWrite = false;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    if (String(url).includes('/documents/notes?')) {
      if (rejectWrite) return Response.json({error:{message:'Test rejection'}},{status:403});
      return Response.json({...body, name:'projects/test/databases/(default)/documents/notes/abc'});
    }
    if (body.idToken === 'user-a') return Response.json({ users: [{ localId: 'uid-a', email: 'a@test.com' }] });
    if (body.idToken === 'user-b') return Response.json({ users: [{ localId: 'uid-b', email: 'b@test.com' }] });
    return Response.json({ error: { message: 'INVALID_ID_TOKEN' } }, { status: 400 });
  });

  const unauth = await worker.fetch(new Request('https://api.test/api/files', {
    method: 'POST',
    body: new TextEncoder().encode('%PDF-1.4\nhello')
  }), mockEnv, {});
  assert.equal(unauth.status, 401);

  const badPdf = await worker.fetch(new Request('https://api.test/api/files', {
    method: 'POST',
    headers: { Authorization: 'Bearer user-a', 'Content-Type': 'application/pdf' },
    body: new TextEncoder().encode('not a pdf')
  }), mockEnv, {});
  assert.equal(badPdf.status, 400);

  const pdfBytes = new TextEncoder().encode('%PDF-1.4\n%test');
  const uploaded = await worker.fetch(new Request('https://api.test/api/files', {
    method: 'POST',
    headers: { Authorization: 'Bearer user-a', 'Content-Type': 'application/pdf', 'X-File-Name': 'unit-1.pdf' },
    body: pdfBytes
  }), mockEnv, {});
  assert.equal(uploaded.status, 201);
  const meta = await uploaded.json();
  assert.equal(meta.storageProvider, 'cloudflare-do');
  assert.ok(meta.downloadUrl.endsWith('/api/files/' + meta.storagePath));

  const fetched = await worker.fetch(new Request(meta.downloadUrl), mockEnv, {});
  assert.equal(fetched.status, 200);
  assert.equal(fetched.headers.get('Content-Type'), 'application/pdf');
  assert.deepEqual(new Uint8Array(await fetched.arrayBuffer()), pdfBytes);

  const wrongOwner = await worker.fetch(new Request(meta.downloadUrl, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer user-b' }
  }), mockEnv, {});
  assert.equal(wrongOwner.status, 403);

  const deleted = await worker.fetch(new Request(meta.downloadUrl, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer user-a' }
  }), mockEnv, {});
  assert.equal(deleted.status, 200);

  const publish = note => worker.fetch(new Request('https://api.test/api/files', {
    method: 'POST',
    headers: { Authorization:'Bearer user-a', 'X-Note':Buffer.from(JSON.stringify(note)).toString('base64') },
    body:pdfBytes
  }), mockEnv, {});
  const note = {title:'Test notes', subject:'Physics', semester:'Semester 1', category:'Exam Prep',
    branches:['IT'], description:'Unicode π', tags:['unit-1']};
  assert.equal((await publish({...note,branches:[]})).status,400);
  assert.equal(store.size,0);
  rejectWrite = true;
  const failed = await publish(note);
  assert.ok(failed.status >= 400);
  assert.equal(store.size,0);
  rejectWrite = false;
  const published = await publish(note);
  assert.equal(published.status,201);
  const created = await published.json();
  assert.equal(created.description,note.description);
  assert.equal(created.uploaderId,'uid-a');
  assert.ok(store.has(created.storagePath));
});
