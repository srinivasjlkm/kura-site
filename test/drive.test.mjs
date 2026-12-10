import test from 'node:test';
import assert from 'node:assert/strict';
import { manifest, localName, describe, download } from '../scripts/drive.mjs';
import { check } from '../worker/watcher.js';

const F = 'application/vnd.google-apps.folder';
const tree = {
  root: [{ id: 'P', name: 'Projects', mimeType: F }, { id: 'S', name: 'site', mimeType: F }, { id: 'x', name: 'notes.pdf', mimeType: 'application/pdf' }],
  P: [{ id: 'p1', name: 'EK Loft', mimeType: F }, { id: 'p2', name: 'Villa', mimeType: F }],
  S: [{ id: 's1', name: 'home.txt', mimeType: 'text/plain', md5Checksum: 'a' }, { id: 'pe', name: 'People', mimeType: F }],
  p1: [{ id: 'i2', name: '02.jpg', mimeType: 'image/jpeg', md5Checksum: 'b' }, { id: 'i1', name: '01.jpg', mimeType: 'image/jpeg', md5Checksum: 'c' },
       { id: 'd1', name: 'info', mimeType: 'application/vnd.google-apps.document', modifiedTime: 't1' }, { id: 'z', name: 'plan.dwg', mimeType: 'application/acad' }],
  p2: [],
  pe: [{ id: 'h1', name: '1 A.txt', mimeType: 'text/plain', md5Checksum: 'd' }],
};
function fakeFetch(calls = []) {
  return async (url, opt) => {
    calls.push(url);
    if (opt?.method === 'POST') return { ok: true, status: 200 };
    const u = new URL(url);
    if (u.pathname.endsWith('/export')) return { ok: true, arrayBuffer: async () => new TextEncoder().encode('Title: X').buffer };
    const q = u.searchParams.get('q');
    if (!q) return { ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
    const parents = [...q.matchAll(/'([^']+)' in parents/g)].map((m) => m[1]);
    if (parents.length !== 1) return { ok: false, status: 403, json: async () => ({ error: { message: 'refused' } }) };
    return { ok: true, json: async () => ({ files: tree[parents[0]] || [] }) };
  };
}

test('manifest asks about one folder at a time and keeps only images and text', async () => {
  const calls = [];
  const m = await manifest(fakeFetch(calls), 'k', 'root');
  assert.equal(calls.length, 6);
  assert.deepEqual(m.projects.map((p) => p.name), ['EK Loft', 'Villa']);
  assert.deepEqual(m.projects[0].files.map((f) => f.name), ['01.jpg', '02.jpg', 'info']);
  assert.deepEqual(m.site.map((f) => f.name), ['home.txt']);
  assert.deepEqual(m.people.map((f) => f.name), ['1 A.txt']);
});
test('a Google Doc becomes a .txt file', async () => {
  assert.equal(localName({ name: 'info', mimeType: 'application/vnd.google-apps.document' }), 'info.txt');
  assert.equal(localName({ name: '01.jpg', mimeType: 'image/jpeg' }), '01.jpg');
  const b = await download(fakeFetch(), 'k', { id: 'd1', name: 'info', mimeType: 'application/vnd.google-apps.document' });
  assert.equal(b.toString(), 'Title: X');
});
test('description changes when a file changes', () => {
  const a = describe(tree.p1);
  const b = describe(tree.p1.map((f) => (f.id === 'i1' ? { ...f, md5Checksum: 'changed' } : f)));
  assert.notEqual(a, b);
  assert.ok(!a.includes('plan.dwg'));
});
test('watcher: records first, then waits for a quiet round before rebuilding once', async () => {
  let saved = null, hooks = 0;
  const env = { GOOGLE_API_KEY: 'k', DRIVE_FOLDER_ID: 'root', DEPLOY_HOOK: 'https://hook', STATE: { get: async () => saved, put: async (k, v) => void (saved = v) } };
  const base = fakeFetch();
  const f = async (u, o) => { if (o?.method === 'POST') hooks++; return base(u, o); };
  assert.match(await check(env, f), /first look/);
  assert.equal(await check(env, f), 'unchanged');
  assert.equal(hooks, 0);
  tree.p2.push({ id: 'n1', name: '01.jpg', mimeType: 'image/jpeg', md5Checksum: 'z' });
  assert.match(await check(env, f), /waiting/);
  assert.equal(await check(env, f), 'rebuild requested');
  assert.equal(await check(env, f), 'unchanged');
  assert.equal(hooks, 1);
  // Removing a project folder is a change too.
  tree.P.pop();
  assert.match(await check(env, f), /waiting/);
  assert.equal(await check(env, f), 'rebuild requested');
  assert.equal(hooks, 2);
});
test('watcher: many folders are covered over several runs before the first look ends', async () => {
  const big = { root: [{ id: 'P', name: 'Projects', mimeType: F }], P: Array.from({ length: 95 }, (_, i) => ({ id: `f${i}`, name: `p${String(i).padStart(2, '0')}`, mimeType: F, modifiedTime: 'a' })) };
  for (const d of big.P) big[d.id] = [{ id: `${d.id}i`, name: '1.jpg', mimeType: 'image/jpeg', md5Checksum: 'x' }];
  let saved = null, hooks = 0, calls = 0;
  const env = { GOOGLE_API_KEY: 'k', DRIVE_FOLDER_ID: 'root', DEPLOY_HOOK: 'https://hook', STATE: { get: async () => saved, put: async (k, v) => void (saved = v) } };
  const f = async (url, opt) => {
    calls++;
    if (opt?.method === 'POST') { hooks++; return { ok: true }; }
    const id = new URL(url).searchParams.get('q').match(/'([^']+)' in parents/)[1];
    return { ok: true, json: async () => ({ files: big[id] || [] }) };
  };
  for (let i = 0; i < 3; i++) { calls = 0; assert.match(await check(env, f), /first look/); assert.ok(calls <= 50, `run used ${calls} requests`); }
  assert.equal(await check(env, f), 'unchanged');
  assert.equal(hooks, 0);
  // One folder gets a new image and Drive bumps its modified time: seen on the very next run.
  big.P[90].modifiedTime = 'b'; big.f90.push({ id: 'new', name: '2.jpg', mimeType: 'image/jpeg', md5Checksum: 'y' });
  assert.match(await check(env, f), /waiting/);
  assert.equal(await check(env, f), 'rebuild requested');
  assert.equal(hooks, 1);
});

test('a Google Doc wins over a .txt file of the same name in the same folder', async () => {
  const { files } = await import('../scripts/drive.mjs');
  const list = [
    { id: 't', name: 'info.txt', mimeType: 'text/plain' },
    { id: 'g', name: 'info', mimeType: 'application/vnd.google-apps.document' },
    { id: 'o', name: 'notes.txt', mimeType: 'text/plain' },
    { id: 'i', name: '01.jpg', mimeType: 'image/jpeg' },
  ];
  assert.deepEqual(files(list).map((f) => f.id).sort(), ['g', 'i', 'o']);
});
