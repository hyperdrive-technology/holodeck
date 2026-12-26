#!/usr/bin/env node
// LOCAL VERIFICATION ONLY: a minimal authenticated npm registry on 127.0.0.1, used to test the
// release tarballs and consumer installs before (or without) the real private publication.
//
//   VERIFY_TOKEN=<any secret> node scripts/verification-registry.mjs <storageDir> [port]
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const [storage, port = '4873'] = process.argv.slice(2);
const token = process.env.VERIFY_TOKEN;
if (!storage || !token) {
  console.error('usage: VERIFY_TOKEN=… verification-registry.mjs <storageDir> [port]');
  process.exit(2);
}
mkdirSync(storage, { recursive: true });
const file = (name, suffix) => join(storage, `${name.replace('/', '__')}${suffix}`);
const load = (name) => (existsSync(file(name, '.json')) ? JSON.parse(readFileSync(file(name, '.json'), 'utf8')) : null);

createServer((req, res) => {
  const reply = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  console.log(req.method, req.url);
  if (req.headers.authorization !== `Bearer ${token}`) return reply(401, { error: 'authentication required' });
  const path = decodeURIComponent(req.url.split('?')[0]).slice(1);
  const [name, tarball] = path.split('/-/');
  if (!/^@hyperdrive-technology\/holodeck-[a-z0-9.-]+$/.test(name)) return reply(404, { error: 'not found' });

  if (req.method === 'GET' && tarball) {
    const local = file(name, `-${tarball.split('-').pop()}`);
    if (!existsSync(local)) return reply(404, { error: 'not found' });
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    return res.end(readFileSync(local));
  }
  if (req.method === 'GET') {
    const doc = load(name);
    return doc ? reply(200, doc) : reply(404, { error: 'not found' });
  }
  if (req.method !== 'PUT') return reply(405, { error: 'method not allowed' });

  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    const body = JSON.parse(Buffer.concat(chunks));
    const doc = load(name) ?? { name, 'dist-tags': {}, versions: {}, time: {} };
    const [[version, manifest]] = Object.entries(body.versions);
    if (doc.versions[version]) return reply(409, { error: 'version exists' });
    const data = Buffer.from(Object.values(body._attachments)[0].data, 'base64');
    const short = name.split('/')[1];
    manifest.dist = {
      tarball: `http://127.0.0.1:${port}/${name}/-/${short}-${version}.tgz`,
      integrity: `sha512-${createHash('sha512').update(data).digest('base64')}`,
      shasum: createHash('sha1').update(data).digest('hex'),
    };
    writeFileSync(file(name, `-${version}.tgz`), data);
    doc.versions[version] = manifest;
    doc['dist-tags'].latest = version;
    // An old timestamp, so pnpm's minimum-release-age rule does not hide a just-published fixture.
    doc.time[version] = '2020-01-01T00:00:00.000Z';
    writeFileSync(file(name, '.json'), JSON.stringify(doc));
    reply(201, { ok: true });
  });
}).listen(Number(port), '127.0.0.1', () => console.log(`LOCAL VERIFICATION registry on http://127.0.0.1:${port}`));
