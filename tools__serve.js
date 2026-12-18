#!/usr/bin/env node
/** Tiny static file server for previewing dist/ locally (applies the "/*" rules from dist/_headers, so CSP is tested too). Not for production use. */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const BASE = fs.existsSync(path.join(__dirname, 'tools__serve.js')) ? __dirname : path.resolve(__dirname, '..'); // flat layout aware
const ROOT = path.resolve(BASE, process.env.DIR || 'dist');
const PORT = Number(process.env.PORT || process.argv[2] || 8080);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.xml': 'application/xml',
  '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon'
};

// Parse the global "/*" block of _headers so local previews behave like production.
function globalHeaders() {
  const f = path.join(ROOT, '_headers');
  if (!fs.existsSync(f) || process.env.NO_HEADERS) return {};
  const out = {};
  let inGlobal = false;
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    if (/^\S/.test(line)) { inGlobal = line.trim() === '/*'; continue; }
    const m = inGlobal && line.match(/^\s+([\w-]+):\s*(.+)$/);
    if (m) out[m[1]] = m[2];
  }
  delete out['Strict-Transport-Security']; // not meaningful over plain http://localhost
  return out;
}
const EXTRA = globalHeaders();

http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = path.join(ROOT, p);
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end('Forbidden'); }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) {
    res.writeHead(404, Object.assign({ 'Content-Type': TYPES['.html'] }, EXTRA));
    return res.end(fs.existsSync(path.join(ROOT, '404.html')) ? fs.readFileSync(path.join(ROOT, '404.html')) : 'Not found');
  }
  res.writeHead(200, Object.assign({ 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }, EXTRA));
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => console.log(`Serving ${path.relative(process.cwd(), ROOT) || '.'} at http://localhost:${PORT}`));
