/*! NetSpeedCheck speed test UI: gauge, controls, results, history. */
(function () {
  'use strict';

  var NSC = window.NSC = window.NSC || {};
  NSC.state = NSC.state || { testing: false };
  var CFG = window.NSC_CONFIG || {};
  var root = document.querySelector('[data-speedtest]');
  if (!root || !NSC.Engine || !CFG.speedTest) return;

  function $(sel) { return root.querySelector(sel); }
  function $$(sel) { return Array.prototype.slice.call(root.querySelectorAll(sel)); }

  var els = {
    start: $('[data-start]'), copy: $('[data-copy]'), phase: $('[data-phase]'),
    value: $('[data-value]'), unit: $('[data-unit]'), bar: $('[data-bar]'), barWrap: $('[data-barwrap]'),
    msg: $('[data-message]'), track: $('[data-gauge-track]'), fill: $('[data-gauge-fill]'),
    needle: $('[data-needle]'), ticks: $('[data-gauge-ticks]'), select: $('[data-server]'),
    serverRow: $('[data-server-row]'), serverLabel: $('[data-server-label]'),
    suit: $('[data-suitability]'), data: $('[data-datausage]')
  };

  /* ---------- gauge ---------- */
  var CX = 150, CY = 150, R = 124, START = 135, SWEEP = 270;
  var TICKS = [0, 5, 10, 25, 50, 100, 250, 500, 1000];
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function frac(v) { return Math.max(0, Math.min(1, Math.log10(1 + v) / Math.log10(1001))); }
  function polar(r, deg) { var a = deg * Math.PI / 180; return [CX + r * Math.cos(a), CY + r * Math.sin(a)]; }
  function fmt(v) { return v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2); }

  function buildGauge() {
    var s = polar(R, START), e = polar(R, START + SWEEP - 0.01);
    var d = 'M ' + s[0].toFixed(2) + ' ' + s[1].toFixed(2) + ' A ' + R + ' ' + R + ' 0 1 1 ' + e[0].toFixed(2) + ' ' + e[1].toFixed(2);
    els.track.setAttribute('d', d);
    els.fill.setAttribute('d', d);
    var ns = 'http://www.w3.org/2000/svg';
    TICKS.forEach(function (t) {
      var ang = START + SWEEP * frac(t);
      var a = polar(R - 20, ang), b = polar(R - 27, ang), l = polar(R - 41, ang);
      var line = document.createElementNS(ns, 'line');
      line.setAttribute('x1', a[0]); line.setAttribute('y1', a[1]);
      line.setAttribute('x2', b[0]); line.setAttribute('y2', b[1]);
      line.setAttribute('class', 'gauge-tick');
      var txt = document.createElementNS(ns, 'text');
      txt.setAttribute('x', l[0]); txt.setAttribute('y', l[1]);
      txt.setAttribute('class', 'gauge-label');
      txt.setAttribute('text-anchor', 'middle'); txt.setAttribute('dominant-baseline', 'middle');
      txt.textContent = t;
      els.ticks.appendChild(line); els.ticks.appendChild(txt);
    });
  }

  var target = 0, shown = 0, raf = 0;
  function render() {
    shown += (target - shown) * (reduceMotion ? 1 : 0.14);
    if (Math.abs(target - shown) < 0.005) shown = target;
    var f = frac(shown);
    els.fill.style.strokeDasharray = (f * 100) + ' 100';
    els.needle.setAttribute('transform', 'rotate(' + (START + SWEEP * f) + ' ' + CX + ' ' + CY + ')');
    els.value.textContent = fmt(shown);
    raf = shown === target ? 0 : requestAnimationFrame(render);
  }
  function setGauge(v) { target = Math.max(0, v); if (!raf) raf = requestAnimationFrame(render); }

  /* ---------- UI state ---------- */
  var PHASE_TEXT = {
    idle: 'Ready', init: 'Connecting…', ping: 'Measuring latency…',
    download: 'Testing download…', upload: 'Testing upload…', done: 'Complete'
  };
  var PHASE_SPAN = { ping: [0, 10], download: [10, 55], upload: [55, 100] };

  function setPhase(name) {
    els.phase.textContent = PHASE_TEXT[name] || name;
    root.setAttribute('data-state', name);
    $$('[data-tile]').forEach(function (t) { t.classList.toggle('is-active', t.getAttribute('data-tile') === name); });
  }
  function setBar(phase, fraction) {
    var span = PHASE_SPAN[phase]; if (!span) return;
    var pct = span[0] + (span[1] - span[0]) * fraction;
    els.bar.style.width = pct.toFixed(1) + '%';
    els.barWrap.setAttribute('aria-valuenow', Math.round(pct));
  }
  function setTile(name, text) { var n = $('[data-res="' + name + '"]'); if (n) n.textContent = text; }
  function message(text, isError) { els.msg.textContent = text || ''; els.msg.classList.toggle('is-error', !!isError); }

  var ERRORS = {
    offline: 'You appear to be offline. Reconnect to the internet and try again.',
    network: 'We could not reach the speed test server. An ad blocker, VPN, firewall or a temporary outage can cause this. Try disabling blockers for this site and restart the test.',
    server: 'The speed test server returned an error. Please try again in a moment.',
    config: 'The speed test is not configured correctly. Site owner: check the servers section in site.config.json.'
  };

  function resetUI() {
    ['download', 'upload', 'ping', 'jitter'].forEach(function (n) { setTile(n, '—'); });
    els.bar.style.width = '0%';
    els.barWrap.setAttribute('aria-valuenow', 0);
    els.unit.textContent = 'Mbps';
    setGauge(0);
    message('');
    if (els.copy) els.copy.hidden = true;
    if (els.suit) els.suit.hidden = true;
    if (els.data) els.data.textContent = '';
  }

  /* ---------- servers ---------- */
  var servers = CFG.speedTest.servers || [];
  if (els.select && servers.length > 1) {
    var auto = new Option('Automatic (lowest latency)', 'auto');
    els.select.add(auto);
    servers.forEach(function (s) { els.select.add(new Option(s.name, s.id)); });
    els.serverRow.hidden = false;
  } else if (els.serverLabel && servers[0]) {
    els.serverLabel.textContent = servers[0].name;
  }

  /* ---------- run ---------- */
  var ctrl = null, last = null;

  function setButton(state) {
    var labels = { idle: 'Start Test', running: 'Stop Test', done: 'Restart Test' };
    els.start.textContent = labels[state];
    els.start.setAttribute('data-mode', state);
  }

  async function start() {
    if (NSC.state.testing) return;
    var conn = navigator.connection;
    if (conn && conn.saveData && !window.confirm('Your browser is in Data Saver mode. A speed test can use hundreds of megabytes. Continue?')) return;

    resetUI();
    NSC.state.testing = true;
    document.documentElement.classList.add('is-testing');
    document.dispatchEvent(new CustomEvent('nsc:test-start'));
    setButton('running');
    ctrl = new AbortController();

    var cfg = Object.assign({}, CFG.speedTest, { serverId: els.select ? els.select.value : 'auto' });
    var handlers = {
      onPhase: function (name, info) {
        if (name === 'server') {
          var m = info.meta, where = m && (m.city || m.colo) ? ' · ' + [m.city, m.colo].filter(Boolean).join(' / ') : '';
          if (els.serverLabel) els.serverLabel.textContent = info.server.name + where;
          return;
        }
        setPhase(name);
        if (name === 'download' || name === 'upload') { setGauge(0); els.unit.textContent = 'Mbps'; }
      },
      onProgress: function (p) {
        setBar(p.phase, p.fraction);
        if (p.phase === 'ping') { if (p.ms != null) setTile('ping', p.ms.toFixed(0)); return; }
        setGauge(p.mbps);
        setTile(p.phase, fmt(p.avgMbps));
      },
      onResult: function (name, v) {
        if (name === 'ping') { setTile('ping', v.ping.toFixed(0)); setTile('jitter', v.jitter.toFixed(1)); }
        else setTile(name, fmt(v));
      }
    };

    try {
      last = await NSC.Engine.run(cfg, handlers, ctrl.signal);
      finish(last);
    } catch (e) {
      setPhase('idle');
      setGauge(0);
      if (e && e.code === 'aborted') message('Test stopped.');
      else message(ERRORS[e && e.code] || ERRORS.network, true);
      setButton('idle');
      if (!(e && e.code === 'aborted') && window.console) console.warn('[NetSpeedCheck]', e);
    } finally {
      NSC.state.testing = false;
      document.documentElement.classList.remove('is-testing');
      document.dispatchEvent(new CustomEvent('nsc:test-end'));
    }
  }

  function finish(r) {
    setPhase('done');
    els.bar.style.width = '100%';
    els.barWrap.setAttribute('aria-valuenow', 100);
    setGauge(r.download);
    setButton('done');
    message('Download ' + fmt(r.download) + ' Mbps, upload ' + fmt(r.upload) + ' Mbps, ping ' + r.ping.toFixed(0) + ' ms, jitter ' + r.jitter.toFixed(1) + ' ms.');
    if (els.copy) els.copy.hidden = false;
    if (els.data) els.data.textContent = 'Data used by this test: ' + ((r.bytesDown + r.bytesUp) / 1048576).toFixed(0) + ' MB.';
    renderSuitability(r);
    saveHistory(r);
  }

  els.start.addEventListener('click', function () {
    if (NSC.state.testing) { if (ctrl) ctrl.abort(); } else start();
  });

  /* ---------- guidance chips (thresholds from typical provider recommendations) ---------- */
  function renderSuitability(r) {
    if (!els.suit) return;
    var items = [
      ['Web & email', r.download >= 3],
      ['HD streaming', r.download >= 8],
      ['4K streaming', r.download >= 25],
      ['Video calls', r.download >= 5 && r.upload >= 3 && r.ping < 150],
      ['Online gaming', r.ping <= 60 && r.jitter <= 20 && r.download >= 10],
      ['Large uploads', r.upload >= 20]
    ];
    var list = els.suit.querySelector('ul');
    list.textContent = '';
    items.forEach(function (it) {
      var li = document.createElement('li');
      li.className = it[1] ? 'chip chip-ok' : 'chip chip-no';
      li.textContent = (it[1] ? '✓ ' : '✗ ') + it[0];
      list.appendChild(li);
    });
    els.suit.hidden = false;
  }

  /* ---------- copy ---------- */
  if (els.copy) {
    els.copy.addEventListener('click', function () {
      if (!last) return;
      var text = 'NetSpeedCheck: download ' + fmt(last.download) + ' Mbps, upload ' + fmt(last.upload) +
        ' Mbps, ping ' + last.ping.toFixed(0) + ' ms, jitter ' + last.jitter.toFixed(1) + ' ms. ' + (CFG.siteUrl || location.origin);
      var done = function () { els.copy.textContent = 'Copied!'; setTimeout(function () { els.copy.textContent = 'Copy result'; }, 1800); };
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
      } else { fallbackCopy(text); done(); }
    });
  }
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (_) { /* ignore */ }
    document.body.removeChild(ta);
  }

  /* ---------- history (localStorage, this browser only) ---------- */
  var KEY = 'nsc.history.v1', MAX = 20;
  function loadHistory() { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (_) { return []; } }
  function saveHistory(r) {
    var h = loadHistory();
    h.unshift({ t: r.time, d: r.download, u: r.upload, p: r.ping, j: r.jitter, s: r.server && r.server.name });
    try { localStorage.setItem(KEY, JSON.stringify(h.slice(0, MAX))); } catch (_) { /* storage blocked */ }
    renderHistory();
  }

  var histBox = document.querySelector('[data-history]');
  function renderHistory() {
    if (!histBox) return;
    var h = loadHistory(), body = histBox.querySelector('tbody'), empty = histBox.querySelector('[data-history-empty]');
    body.textContent = '';
    histBox.querySelector('table').hidden = !h.length;
    histBox.querySelector('[data-history-clear]').hidden = !h.length;
    empty.hidden = !!h.length;
    h.forEach(function (x) {
      var tr = document.createElement('tr');
      [new Date(x.t).toLocaleString(), fmt(x.d), fmt(x.u), x.p.toFixed(0), x.j.toFixed(1)].forEach(function (c) {
        var td = document.createElement('td'); td.textContent = c; tr.appendChild(td);
      });
      body.appendChild(tr);
    });
  }
  if (histBox) {
    histBox.querySelector('[data-history-clear]').addEventListener('click', function () {
      try { localStorage.removeItem(KEY); } catch (_) { /* ignore */ }
      renderHistory();
    });
    renderHistory();
  }

  buildGauge();
  setGauge(0);
  setButton('idle');
  setPhase('idle');
})();
