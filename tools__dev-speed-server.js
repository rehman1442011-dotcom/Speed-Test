#!/usr/bin/env node
/**
 * Local LibreSpeed-protocol backend for DEVELOPMENT AND TESTING ONLY.
 *
 * Implements the endpoints the NetSpeedCheck engine uses with type "librespeed":
 *   GET  /garbage.php?ckSize=<MiB>   streams random data
 *   GET|POST /empty.php              ping target and upload sink
 *   GET  /getIP.php                  client IP
 * All data really crosses the socket; nothing is faked. Over localhost you will
 * see very high speeds. Use --rate to throttle the real transfer so you can check
 * that the measured value matches the configured one (a built-in accuracy test).
 *
 *   node tools/dev-speed-server.js [--port 8787] [--rate 100]   (rate in Mbps shared by all connections in each direction; 0 = unlimited)
 *
 * Do NOT use this in production. Use LibreSpeed (see README) or Cloudflare.
 */
'use strict';

const http = require('http');
const crypto = require('crypto');

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? Number(argv[i + 1]) : d; };
const PORT = opt('--port', 8787);
const RATE = opt('--rate', 0); // Mbps
const bytesPerSec = RATE > 0 ? (RATE * 1e6) / 8 : Infinity;
const BLOCK = crypto.randomBytes(1 << 20);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Encoding, Content-Type',
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  'Pragma': 'no-cache'
};

function sendDownload(req, res, totalBytes) {
  res.writeHead(200, Object.assign({ 'Content-Type': 'application/octet-stream', 'Content-Length': totalBytes }, CORS));
  let sent = 0, closed = false;
  req.on('close', () => { closed = true; });
  res.on('close', () => { closed = true; });

  if (bytesPerSec === Infinity) {
    (function pump() {
      while (!closed && sent < totalBytes) {
        const n = Math.min(65536, totalBytes - sent);
        sent += n;
        if (!res.write(BLOCK.subarray(0, n))) return res.once('drain', pump);
      }
      if (!closed) res.end();
    })();
    return;
  }
  activeDownloads.add({ req, res, get closed() { return closed; }, get left() { return totalBytes - sent; }, add(n) { sent += n; res.write(BLOCK.subarray(0, n)); }, end() { if (!closed) res.end(); } });
}

// Shared limiter: --rate applies to ALL concurrent downloads together (like a real link).
const activeDownloads = new Set();
if (bytesPerSec !== Infinity) {
  const TICK = 10; // ms
  let carry = 0;
  setInterval(() => {
    for (const d of activeDownloads) if (d.closed || d.left <= 0) { d.end(); activeDownloads.delete(d); }
    if (!activeDownloads.size) { carry = 0; return; }
    carry += bytesPerSec * TICK / 1000;
    const per = Math.floor(carry / activeDownloads.size);
    if (per < 1) return;
    for (const d of activeDownloads) {
      const n = Math.min(per, d.left, BLOCK.length);
      d.add(n); carry -= n;
    }
  }, TICK);
}

let upStart = 0, upGot = 0, upActive = 0;
function sink(req, res) {
  if (upActive === 0) { upStart = Date.now(); upGot = 0; }
  upActive++;
  const done = () => { upActive = Math.max(0, upActive - 1); };
  req.on('data', (c) => {
    upGot += c.length;
    if (bytesPerSec !== Infinity) { // shared limit: pause sockets so TCP back-pressure slows the client
      const due = upStart + (upGot / bytesPerSec) * 1000 - Date.now();
      if (due > 5) { req.pause(); setTimeout(() => req.resume(), due); }
    }
  });
  req.on('close', done);
  req.on('end', () => { res.writeHead(200, CORS); res.end(); });
  req.on('error', () => { try { res.end(); } catch (_) { /* ignore */ } });
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  if (url.pathname === '/garbage.php') {
    const mib = Math.min(1024, Math.max(1, parseInt(url.searchParams.get('ckSize') || '4', 10)));
    return sendDownload(req, res, mib * 1048576);
  }
  if (url.pathname === '/empty.php') return sink(req, res);
  if (url.pathname === '/getIP.php') {
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, CORS));
    return res.end(JSON.stringify({ processedString: req.socket.remoteAddress, rawIspInfo: '' }));
  }
  res.writeHead(404, CORS); res.end('not found');
}).listen(PORT, () => {
  console.log(`[dev-speed-server] LibreSpeed-compatible backend on http://localhost:${PORT}  (rate: ${RATE ? RATE + ' Mbps' : 'unlimited'})`);
});
