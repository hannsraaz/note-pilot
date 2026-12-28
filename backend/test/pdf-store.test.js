import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { PdfStore, MAX_PDF_BYTES } from '../src/pdf-store.js';

test('SQLite preserves multi-chunk PDF bytes and limits deletion to the uploader', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const storage = {
    sql: { exec(sql, ...params) {
      if (sql.includes('CREATE TABLE')) return db.exec(sql);
      if (!sql.startsWith('SELECT')) return db.prepare(sql).run(...params);
      const rows = db.prepare(sql).all(...params);
      rows.toArray = () => rows;
      return rows;
    }},
    deleteAll() { db.exec('DELETE FROM chunks; DELETE FROM meta;'); }
  };
  const store = new PdfStore({storage, blockConcurrencyWhile: fn => fn()}, {});
  const call = (method, uid, body) => store.fetch(new Request(
    'https://internal/' + (method === 'PUT' ? 'store' : 'file'),
    {method, headers: {'X-File-Id':'file1','X-Uploader-Id':uid,'X-File-Name':'report.pdf'}, body}
  ));
  const bytes = new Uint8Array(1048580);
  bytes.set(new TextEncoder().encode('%PDF-1.7'));
  bytes[524288] = 21;
  bytes[1048579] = 75;
  assert.equal((await call('PUT','a',bytes)).status,201);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM chunks').get().n,3);
  assert.equal((await call('DELETE','b')).status,403);
  assert.deepEqual(new Uint8Array(await (await call('GET','')).arrayBuffer()),bytes);
  assert.equal((await call('DELETE','a')).status,200);
  assert.equal((await call('GET','')).status,404);
  assert.equal((await call('PUT','a',new Uint8Array(MAX_PDF_BYTES+1))).status,413);
});
