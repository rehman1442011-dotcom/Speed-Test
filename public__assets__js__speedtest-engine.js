/*!
 * NetSpeedCheck speed test engine
 * ------------------------------------------------------------------
 * Measures REAL throughput and latency against a configured server.
 * Nothing in this file generates, estimates or simulates a result:
 *   - Download: bytes actually received over N parallel HTTP streams.
 *   - Upload:   bytes actually sent over N parallel XHR POST requests.
 *   - Ping:     round-trip time of tiny HTTP requests (not ICMP).
 *   - Jitter:   mean absolute difference between consecutive pings.
 *
 * Supported backends (see site.config.json -> speedTest.servers):
 *   type "cloudflare"  -> https://speed.cloudflare.com  (__down / __up / meta)
 *   type "librespeed"  -> any LibreSpeed backend (garbage.php / empty.php)
 */
(function (global) {
  'use strict';

  var MB = 1048576;

  var ADAPTERS = {
    cloudflare: {
      ping: function (s) { return s.url + '/__down?bytes=0'; },
      down: function (s) { return s.url + '/__down?bytes=25000000'; },
      up: function (s) { return s.url + '/__up'; },
      meta: function (s) { return s.url + '/meta'; },
      uploadMax: 16 * MB
    },
    librespeed: {
      ping: function (s) { return s.url + '/empty.php'; },
      down: function (s) { return s.url + '/garbage.php?ckSize=100'; },
      up: function (s) { return s.url + '/empty.php'; },
      meta: null,
      uploadMax: 7 * MB // stay under PHP's default 8 MB post_max_size
    }
  };

  /* ---------- helpers ---------- */

  function EngineError(code, message, cause) {
    var e = new Error(message);
    e.name = 'EngineError';
    e.code = code; // offline | network | server | aborted | config
    e.cause = cause;
    return e;
  }

  function abortError() { return EngineError('aborted', 'Test stopped'); }
  function isAbort(e) { return !!e && (e.name === 'AbortError' || e.code === 'aborted'); }
  function rand() { return Math.random().toString(36).slice(2); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function withParam(url, key, value) {
    return url + (url.indexOf('?') === -1 ? '?' : '&') + key + '=' + encodeURIComponent(value);
  }

  function adapterFor(server) {
    var a = ADAPTERS[server && server.type];
    if (!a) throw EngineError('config', 'Unknown server type: ' + (server && server.type));
    return a;
  }

  function normalizeServer(s) {
    return Object.assign({}, s, { url: String(s.url).replace(/\/+$/, '') });
  }

  /** fetch wrapper: consistent options + friendly error codes */
  async function request(url, opts) {
    try {
      return await fetch(url, Object.assign({
        cache: 'no-store', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer'
      }, opts));
    } catch (e) {
      if (isAbort(e)) throw e;
      throw EngineError(navigator.onLine === false ? 'offline' : 'network',
        'Could not reach the test server', e);
    }
  }

  /** AbortSignal that aborts when `parent` aborts or `ms` elapses */
  function linkedSignal(parent, ms) {
    var ctrl = new AbortController();
    var timer = ms ? setTimeout(function () { ctrl.abort(); }, ms) : null;
    function onParent() { ctrl.abort(); }
    if (parent) {
      if (parent.aborted) ctrl.abort(); else parent.addEventListener('abort', onParent, { once: true });
    }
    return {
      signal: ctrl.signal,
      done: function () { if (timer) clearTimeout(timer); if (parent) parent.removeEventListener('abort', onParent); }
    };
  }

  function summarize(samples) {
    if (!samples.length) return null;
    var sorted = samples.slice().sort(function (a, b) { return a - b; });
    var n = sorted.length;
    var median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
    var sum = 0, i;
    for (i = 0; i < n; i++) sum += samples[i];
    var jit = 0;
    for (i = 1; i < n; i++) jit += Math.abs(samples[i] - samples[i - 1]);
    return {
      count: n, min: sorted[0], max: sorted[n - 1], avg: sum / n,
      median: median, jitter: n > 1 ? jit / (n - 1) : 0
    };
  }

  /* ---------- ping ---------- */

  /** Prefer Resource Timing (request->first byte); fall back to wall clock. */
  function rttFromResourceTiming(url) {
    try {
      var list = performance.getEntriesByName(url, 'resource');
      var e = list[list.length - 1];
      if (e && e.requestStart > 0 && e.responseStart > e.requestStart) {
        return e.responseStart - e.requestStart;
      }
    } catch (_) { /* ignore */ }
    return null;
  }

  async function pingOnce(server, signal) {
    var url = withParam(adapterFor(server).ping(server), 'r', rand());
    var link = linkedSignal(signal, 4000);
    try {
      var t0 = performance.now();
      var res = await request(url, { signal: link.signal });
      if (!res.ok) throw EngineError('server', 'Test server answered HTTP ' + res.status);
      await res.arrayBuffer();
      var wall = performance.now() - t0;
      var rt = rttFromResourceTiming(url);
      return rt !== null ? rt : wall;
    } catch (e) {
      if (isAbort(e) && signal && signal.aborted) throw abortError();
      if (isAbort(e)) throw EngineError('network', 'Ping timed out', e);
      throw e;
    } finally { link.done(); }
  }

  /**
   * Run `count` pings. The first request (DNS + TLS handshake) is a warm-up
   * and is discarded. Failed/timed-out pings count as packet loss.
   * Resolves to { samples[], lost, ...summary }.
   */
  async function ping(server, count, opts) {
    opts = opts || {};
    var signal = opts.signal;
    try { performance.clearResourceTimings(); } catch (_) { /* ignore */ }
    await pingOnce(server, signal); // warm-up; a failure here is fatal and informative
    var samples = [], lost = 0;
    for (var i = 0; i < count; i++) {
      if (signal && signal.aborted) throw abortError();
      try {
        var ms = await pingOnce(server, signal);
        samples.push(ms);
        if (opts.onSample) opts.onSample(ms, i + 1, count, false);
      } catch (e) {
        if (e.code === 'aborted') throw e;
        lost++;
        if (opts.onSample) opts.onSample(null, i + 1, count, true);
      }
      await sleep(40);
    }
    if (!samples.length) throw EngineError('network', 'All ping requests failed');
    var out = summarize(samples);
    out.samples = samples;
    out.lost = lost;
    out.sent = count;
    return out;
  }

  /* ---------- throughput (shared by download & upload) ---------- */

  /**
   * Generic timed multi-stream measurement.
   * cfg: { phase, seconds, grace, streams, drainMs, signal, onProgress, makeWorker(ctx), bytesAt? }
   * ctx: { signal, add(bytes), record(t0, t1, bytes), isStopped(), track(cancelFn) -> untrack }
   *
   * Two accounting modes:
   *  - add(bytes)        : bytes counted as they arrive (download; received bytes are delivered bytes)
   *  - record(t0,t1,n)   : a COMPLETED request of n bytes, credited evenly over [t0,t1] (upload).
   *    Browsers report upload progress when data enters socket buffers, not when the server has it,
   *    so only completed requests are trusted. After the time is up we let in-flight requests finish
   *    (drainMs) so every byte inside the measured window is accounted for.
   * The reported speed excludes the first `grace` seconds (TCP slow start).
   */
  async function measure(cfg) {
    var duration = cfg.seconds * 1000;
    var grace = Math.min(cfg.grace * 1000, duration * 0.4);
    var ctrl = new AbortController();
    var stopping = false, stopped = false, aborted = false;
    var total = 0, failed = 0, firstErr = null;
    var done = [];                 // completed requests (record mode)
    var cancels = new Set();

    function creditedAt(t) {
      var sum = 0;
      for (var i = 0; i < done.length; i++) {
        var r = done[i];
        if (t >= r[1]) sum += r[2];
        else if (t > r[0]) sum += r[2] * (t - r[0]) / (r[1] - r[0] || 1);
      }
      return sum;
    }
    var recordMode = !!cfg.recordMode;
    function bytesNow(t) { return recordMode ? creditedAt(t) : total; }

    var ctx = {
      signal: ctrl.signal,
      add: function (n) { if (n > 0) total += n; },
      record: function (t0, t1, n) { done.push([t0, t1, n]); },
      isStopped: function () { return stopping || stopped; },
      track: function (fn) { cancels.add(fn); return function () { cancels.delete(fn); }; }
    };

    function halt() {
      if (stopped) return;
      stopping = stopped = true;
      ctrl.abort();
      cancels.forEach(function (fn) { try { fn(); } catch (_) { /* ignore */ } });
      cancels.clear();
    }

    function onExternalAbort() { aborted = true; halt(); }
    if (cfg.signal) {
      if (cfg.signal.aborted) throw abortError();
      cfg.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    var t0 = performance.now();
    var ring = [[t0, 0]];
    var graceBytes = null, graceTime = null, endTime = t0;

    var workers = [];
    for (var i = 0; i < cfg.streams; i++) {
      workers.push(cfg.makeWorker(ctx, i).catch(function (e) {
        if (stopped || isAbort(e)) return;
        failed++;
        if (!firstErr) firstErr = e;
      }));
    }

    await new Promise(function (resolve) {
      var timer = setInterval(function () {
        var t = performance.now(), el = t - t0;
        var b = bytesNow(t);

        ring.push([t, b]);
        while (ring.length > 2 && t - ring[0][0] > 1500) ring.shift();
        var span = (t - ring[0][0]) / 1000;
        var inst = span > 0 ? ((b - ring[0][1]) * 8) / span / 1e6 : 0;

        if (graceTime === null && el >= grace) { graceTime = t; graceBytes = b; }
        var avg = (graceTime !== null && t > graceTime)
          ? ((b - graceBytes) * 8) / ((t - graceTime) / 1000) / 1e6 : inst;

        if (cfg.onProgress && !stopping) {
          cfg.onProgress({
            phase: cfg.phase, mbps: Math.max(0, inst), avgMbps: Math.max(0, avg),
            fraction: Math.min(1, el / duration), bytes: b
          });
        }
        if (aborted || el >= duration || failed >= cfg.streams) {
          endTime = t;
          stopping = true;           // no new requests from here on
          clearInterval(timer);
          resolve();
        }
      }, 150);
    });

    // Let in-flight requests finish (upload) so their bytes can be credited; then cancel the rest.
    if (!aborted && cfg.drainMs) {
      await Promise.race([Promise.all(workers), sleep(cfg.drainMs)]);
    }
    halt();
    await Promise.all(workers);
    if (cfg.signal) cfg.signal.removeEventListener('abort', onExternalAbort);

    if (aborted) throw abortError();
    if (failed >= cfg.streams) {
      throw firstErr && firstErr.name === 'EngineError' ? firstErr
        : EngineError('network', 'Connection to the test server was interrupted', firstErr);
    }

    var gT = graceTime !== null ? graceTime : t0;
    var endBytes = bytesNow(endTime);
    var gB = graceTime !== null ? (recordMode ? creditedAt(gT) : graceBytes) : 0;
    if (endBytes === 0) throw EngineError('network', 'No data was transferred');
    var secs = (endTime - gT) / 1000;
    var mbps = secs > 0 ? ((endBytes - gB) * 8) / secs / 1e6 : 0;
    var moved = recordMode ? done.reduce(function (a, r) { return a + r[2]; }, 0) : total;
    return { mbps: mbps, bytes: moved, seconds: (endTime - t0) / 1000 };
  }

  /* ---------- download ---------- */

  function download(server, opts) {
    var ad = adapterFor(server);
    return measure({
      phase: 'download',
      seconds: opts.seconds, grace: opts.grace, streams: opts.streams, drainMs: 0,
      signal: opts.signal, onProgress: opts.onProgress,
      makeWorker: async function (ctx) {
        while (!ctx.isStopped()) {
          var res = await request(withParam(ad.down(server), 'r', rand()), { signal: ctx.signal });
          if (!res.ok) throw EngineError('server', 'Test server answered HTTP ' + res.status);
          if (res.body && res.body.getReader) {
            var reader = res.body.getReader();
            for (;;) {
              var chunk = await reader.read();
              if (chunk.done) break;
              ctx.add(chunk.value.byteLength);
            }
          } else {
            ctx.add((await res.arrayBuffer()).byteLength); // very old browsers
          }
        }
      }
    });
  }

  /* ---------- upload ---------- */

  function makePayload(bytes) {
    // Random (incompressible) data. getRandomValues is limited to 64 KiB per call.
    var parts = [], block = new Uint8Array(65536);
    for (var i = 0; i < bytes / 65536; i++) {
      crypto.getRandomValues(block);
      parts.push(block.slice());
    }
    return new Blob(parts); // no Content-Type: keeps the upload a CORS "simple request" (no preflight)
  }

  function postBlob(url, blob, ctx) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      var untrack = ctx.track(function () { xhr.abort(); });
      xhr.open('POST', url, true);
      xhr.onload = function () {
        untrack();
        if (xhr.status >= 200 && xhr.status < 300) resolve();
        else reject(EngineError('server', 'Test server answered HTTP ' + xhr.status));
      };
      xhr.onerror = function () {
        untrack();
        reject(EngineError(navigator.onLine === false ? 'offline' : 'network', 'Could not reach the test server'));
      };
      xhr.onabort = function () { untrack(); reject(abortError()); };
      xhr.send(blob);
    });
  }

  function upload(server, opts) {
    var ad = adapterFor(server);
    var payload = makePayload(ad.uploadMax);
    var MIN = 128 * 1024;
    return measure({
      phase: 'upload', recordMode: true,
      seconds: opts.seconds, grace: opts.grace, streams: opts.streams, drainMs: 3000,
      signal: opts.signal, onProgress: opts.onProgress,
      makeWorker: async function (ctx) {
        var size = MIN;
        while (!ctx.isStopped()) {
          var t0 = performance.now();
          await postBlob(withParam(ad.up(server), 'r', rand()), payload.slice(0, size), ctx);
          var t1 = performance.now();
          ctx.record(t0, t1, size);
          // Size the next request to take roughly 0.8 s on this stream (bounded growth).
          var rate = size / Math.max(0.001, (t1 - t0) / 1000);
          size = Math.max(MIN, Math.min(ad.uploadMax, size * 4, Math.round(rate * 0.8)));
        }
      }
    });
  }

  /* ---------- server selection & metadata ---------- */

  async function selectServer(servers, preferredId, signal) {
    var list = servers.map(normalizeServer);
    if (!list.length) throw EngineError('config', 'No speed test servers configured');
    if (preferredId && preferredId !== 'auto') {
      var chosen = list.filter(function (s) { return s.id === preferredId; })[0];
      if (chosen) return chosen;
    }
    if (list.length === 1) return list[0];

    var best = null, bestMs = Infinity;
    for (var i = 0; i < list.length; i++) {
      try {
        await pingOnce(list[i], signal); // warm-up
        var a = await pingOnce(list[i], signal), b = await pingOnce(list[i], signal);
        var ms = Math.min(a, b);
        if (ms < bestMs) { bestMs = ms; best = list[i]; }
      } catch (e) {
        if (e.code === 'aborted') throw e; // unreachable servers are skipped
      }
    }
    if (!best) throw EngineError('network', 'None of the configured test servers could be reached');
    return best;
  }

  /** Best-effort server/client metadata. Never throws. */
  async function fetchMeta(server) {
    var ad = adapterFor(server);
    if (!ad.meta) return null;
    var link = linkedSignal(null, 4000);
    try {
      var res = await request(ad.meta(server), { signal: link.signal });
      if (!res.ok) return null;
      var j = await res.json();
      return {
        ip: j.clientIp || null, isp: j.asOrganization || null,
        city: j.city || null, country: j.country || null, colo: j.colo || null
      };
    } catch (_) { return null; } finally { link.done(); }
  }

  /* ---------- orchestration ---------- */

  /**
   * Full test: ping -> download -> upload.
   * handlers: { onPhase(name, info), onProgress(p), onResult(name, value) }
   */
  async function run(cfg, handlers, signal) {
    handlers = handlers || {};
    var phase = function (n, info) { if (handlers.onPhase) handlers.onPhase(n, info || {}); };

    if (navigator.onLine === false) throw EngineError('offline', 'You appear to be offline');

    phase('init');
    var server = await selectServer(cfg.servers, cfg.serverId, signal);
    var meta = await fetchMeta(server);
    phase('server', { server: server, meta: meta });

    phase('ping');
    var p = await ping(server, cfg.pingSamples, {
      signal: signal,
      onSample: function (ms, i, n) {
        if (handlers.onProgress) handlers.onProgress({ phase: 'ping', ms: ms, fraction: i / n });
      }
    });

    var result = function (name, value) { if (handlers.onResult) handlers.onResult(name, value); };
    result('ping', { ping: p.median, jitter: p.jitter, loss: p.sent ? (p.lost / p.sent) * 100 : 0 });

    phase('download');
    var d = await download(server, {
      seconds: cfg.downloadSeconds, grace: cfg.graceSeconds, streams: cfg.downloadStreams,
      signal: signal, onProgress: handlers.onProgress
    });
    result('download', d.mbps);

    phase('upload');
    var u = await upload(server, {
      seconds: cfg.uploadSeconds, grace: cfg.graceSeconds, streams: cfg.uploadStreams,
      signal: signal, onProgress: handlers.onProgress
    });
    result('upload', u.mbps);

    phase('done');
    return {
      time: Date.now(),
      server: { id: server.id, name: server.name, type: server.type },
      meta: meta,
      ping: p.median, pingMin: p.min, jitter: p.jitter, loss: p.sent ? (p.lost / p.sent) * 100 : 0,
      download: d.mbps, upload: u.mbps,
      bytesDown: d.bytes, bytesUp: u.bytes
    };
  }

  var NSC = global.NSC = global.NSC || {};
  NSC.Engine = {
    run: run, ping: ping, pingOnce: pingOnce, download: download, upload: upload,
    selectServer: selectServer, fetchMeta: fetchMeta, summarize: summarize,
    normalizeServer: normalizeServer, EngineError: EngineError
  };
})(window);
