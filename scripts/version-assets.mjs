import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const version = process.env.GITHUB_SHA;
if (!/^[a-f0-9]{40}$/.test(version || '')) throw new Error('GITHUB_SHA is required');
async function visit(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) { await visit(path); continue; }
    if (!/\.(html|js|webmanifest)$/.test(entry.name)) continue;
    const source = await readFile(path, 'utf8');
    const updated = source.replace(/(["'])(\.{0,2}\/[^"'?]+\.(?:js|css))\1/g,
      (_match, quote, url) => `${quote}${url}?v=${version}${quote}`);
    const branded = updated.replace(/(["'])(\.\/(?:app\.webmanifest|assets\/app-(?:192|512|maskable)\.png))\1/g,
      (_match, quote, url) => `${quote}${url}?v=${version}${quote}`);
    await writeFile(path, branded);
  }
}
await visit('_site');
