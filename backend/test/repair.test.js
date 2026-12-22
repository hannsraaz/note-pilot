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
  t.mock.method(globalThis, 'fetch', async url => {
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
  const notes = await read('semester=Semester+8&limit=all');
  assert.equal(notes.length, 101);
  assert.ok(notes.some(note => note.id === '100'));
  assert.ok(notes.every(note => note.semester === 'Semester 8'));
  assert.equal((await read('semester=Semester+8')).length, 30);
});
