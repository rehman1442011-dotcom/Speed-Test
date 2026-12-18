/*! NetSpeedCheck connection tools: public IP, ISP, status, Network Information API. */
(function () {
  'use strict';

  var NSC = window.NSC = window.NSC || {};
  var CFG = window.NSC_CONFIG || {};

  function q(sel, ctx) { return (ctx || document).querySelector(sel); }
  function qa(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }
  function setAll(attr, text) { qa('[' + attr + ']').forEach(function (n) { n.textContent = text; }); }

  /* ---------- online / offline status ---------- */
  function paintStatus() {
    var on = navigator.onLine !== false;
    qa('[data-conn-pill]').forEach(function (p) {
      p.classList.toggle('is-offline', !on);
      p.querySelector('span:last-child').textContent = on ? 'Online' : 'Offline';
    });
    setAll('data-online', on ? 'Your device reports it is online' : 'Your device reports it is offline');
  }
  window.addEventListener('online', paintStatus);
  window.addEventListener('offline', paintStatus);

  /* ---------- Network Information API (Chromium only; no SSID/signal access exists) ---------- */
  function paintNetwork() {
    var c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    var na = 'Not provided by this browser';
    if (!c) {
      ['data-nettype', 'data-effective', 'data-downlink', 'data-rtt', 'data-savedata'].forEach(function (a) { setAll(a, na); });
      return;
    }
    var types = { wifi: 'Wi-Fi', cellular: 'Cellular', ethernet: 'Ethernet', bluetooth: 'Bluetooth', wimax: 'WiMAX', other: 'Other', none: 'None', unknown: 'Unknown' };
    setAll('data-nettype', c.type ? (types[c.type] || c.type) : na);
    setAll('data-effective', c.effectiveType ? c.effectiveType.toUpperCase() : na);
    setAll('data-downlink', typeof c.downlink === 'number' ? c.downlink + ' Mbps (browser estimate, capped)' : na);
    setAll('data-rtt', typeof c.rtt === 'number' ? c.rtt + ' ms (browser estimate)' : na);
    setAll('data-savedata', typeof c.saveData === 'boolean' ? (c.saveData ? 'On' : 'Off') : na);
    if (c.addEventListener) c.addEventListener('change', paintNetwork);
  }

  /* ---------- public IP + ISP ---------- */
  var LOOKUPS = {
    'cloudflare-meta': async function () {
      var r = await fetch('https://speed.cloudflare.com/meta', { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!r.ok) throw new Error('http ' + r.status);
      var j = await r.json();
      if (!j.clientIp) throw new Error('no ip');
      return { ip: j.clientIp, isp: j.asOrganization, city: j.city, country: j.country };
    },
    ipwho: async function () {
      var r = await fetch('https://ipwho.is/', { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!r.ok) throw new Error('http ' + r.status);
      var j = await r.json();
      if (!j.success || !j.ip) throw new Error('lookup failed');
      return { ip: j.ip, isp: j.connection && (j.connection.isp || j.connection.org), city: j.city, country: j.country_code };
    }
  };

  var loading = false;
  async function lookupIP() {
    if (loading) return;
    loading = true;
    setAll('data-ip', 'Checking…'); setAll('data-isp', 'Checking…'); setAll('data-loc', 'Checking…');
    var order = CFG.ipLookup || ['cloudflare-meta', 'ipwho'], info = null;
    for (var i = 0; i < order.length && !info; i++) {
      try { info = await LOOKUPS[order[i]](); } catch (_) { /* try next provider */ }
    }
    if (info) {
      setAll('data-ip', info.ip);
      setAll('data-isp', info.isp || 'Not available');
      setAll('data-loc', [info.city, info.country].filter(Boolean).join(', ') || 'Not available');
    } else {
      var msg = navigator.onLine === false ? 'You are offline' : 'Lookup failed (blocked or unavailable)';
      setAll('data-ip', msg); setAll('data-isp', 'Unavailable'); setAll('data-loc', 'Unavailable');
    }
    loading = false;
  }

  /* ---------- active reachability check (real request, not just navigator.onLine) ---------- */
  async function checkReachability(btn) {
    var out = q('[data-reach]');
    if (!out || !NSC.Engine || !CFG.speedTest) return;
    btn.disabled = true; out.textContent = 'Checking…'; out.classList.remove('is-error');
    try {
      var server = NSC.Engine.normalizeServer(CFG.speedTest.servers[0]);
      var ms = await NSC.Engine.pingOnce(server);
      out.textContent = 'Internet reachable · response in ' + ms.toFixed(0) + ' ms';
    } catch (e) {
      out.textContent = e.code === 'offline' ? 'Offline: no network connection' : 'Could not reach the internet test server';
      out.classList.add('is-error');
    }
    btn.disabled = false;
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-refresh-ip],[data-check-conn]') : null;
    if (!t) return;
    if (t.hasAttribute('data-refresh-ip')) lookupIP(); else checkReachability(t);
  });

  paintStatus();
  paintNetwork();
  if (q('[data-ip]')) lookupIP();
})();
