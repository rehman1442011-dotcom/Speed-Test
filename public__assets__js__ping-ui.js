/*! NetSpeedCheck ping tool: live latency samples, jitter and packet loss. */
(function () {
  'use strict';

  var NSC = window.NSC = window.NSC || {};
  NSC.state = NSC.state || { testing: false };
  var CFG = window.NSC_CONFIG || {};
  var root = document.querySelector('[data-pingtest]');
  if (!root || !NSC.Engine || !CFG.speedTest) return;

  function $(s) { return root.querySelector(s); }
  var btn = $('[data-start]'), msg = $('[data-message]'), chart = $('[data-chart]'),
    rating = $('[data-rating]'), serverLabel = $('[data-server-label]'), bar = $('[data-bar]');
  var out = {
    current: $('[data-p="current"]'), min: $('[data-p="min"]'), avg: $('[data-p="avg"]'),
    max: $('[data-p="max"]'), jitter: $('[data-p="jitter"]'), loss: $('[data-p="loss"]')
  };
  var total = CFG.speedTest.pingPageSamples || 25;
  var ctrl = null;

  var ERR = {
    offline: 'You appear to be offline. Reconnect and try again.',
    network: 'The ping server could not be reached. Check for ad blockers, VPNs or firewalls and try again.',
    server: 'The ping server returned an error. Please try again shortly.',
    config: 'Ping test is not configured correctly (see site.config.json).'
  };

  function setMsg(t, err) { msg.textContent = t || ''; msg.classList.toggle('is-error', !!err); }

  function draw(samples) {
    var W = 600, H = 160, pad = 8;
    var max = Math.max(50, Math.max.apply(null, samples.concat([1])) * 1.15);
    var step = (W - pad * 2) / Math.max(total - 1, 1);
    var pts = samples.map(function (v, i) {
      return v == null ? null : [pad + i * step, H - pad - (v / max) * (H - pad * 2)];
    });
    var path = '', open = false;
    pts.forEach(function (p) {
      if (!p) { open = false; return; }
      path += (open ? ' L ' : ' M ') + p[0].toFixed(1) + ' ' + p[1].toFixed(1);
      open = true;
    });
    chart.querySelector('[data-line]').setAttribute('d', path.trim());
    var dots = chart.querySelector('[data-dots]');
    dots.textContent = '';
    pts.forEach(function (p) {
      if (!p) return;
      var c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('cx', p[0]); c.setAttribute('cy', p[1]); c.setAttribute('r', 3);
      dots.appendChild(c);
    });
    chart.querySelector('[data-ymax]').textContent = Math.round(max) + ' ms';
  }

  function rate(ms, jitter) {
    if (ms < 20 && jitter < 5) return 'Excellent: ideal for competitive gaming and live calls.';
    if (ms < 50 && jitter < 15) return 'Good: fine for gaming, video calls and streaming.';
    if (ms < 100 && jitter < 30) return 'Fair: fine for browsing and calls; fast-paced games may feel laggy.';
    return 'Poor: expect noticeable delay. Try a wired connection or restart your router.';
  }

  async function run() {
    if (NSC.state.testing) { if (ctrl) ctrl.abort(); return; }
    NSC.state.testing = true;
    document.documentElement.classList.add('is-testing');
    btn.textContent = 'Stop Test';
    setMsg('Connecting…');
    rating.textContent = '';
    Object.keys(out).forEach(function (k) { out[k].textContent = '—'; });
    bar.style.width = '0%';
    var samples = [];
    draw(samples);
    ctrl = new AbortController();

    try {
      var server = await NSC.Engine.selectServer(CFG.speedTest.servers, 'auto', ctrl.signal);
      var meta = await NSC.Engine.fetchMeta(server);
      if (serverLabel) serverLabel.textContent = server.name + (meta && (meta.city || meta.colo) ? ' · ' + [meta.city, meta.colo].filter(Boolean).join(' / ') : '');
      setMsg('Measuring latency…');
      var r = await NSC.Engine.ping(server, total, {
        signal: ctrl.signal,
        onSample: function (ms, i) {
          samples.push(ms);
          bar.style.width = (i / total * 100) + '%';
          if (ms != null) out.current.textContent = ms.toFixed(0);
          var ok = samples.filter(function (x) { return x != null; });
          if (ok.length) {
            var s = NSC.Engine.summarize(ok);
            out.min.textContent = s.min.toFixed(0); out.avg.textContent = s.avg.toFixed(0);
            out.max.textContent = s.max.toFixed(0); out.jitter.textContent = s.jitter.toFixed(1);
          }
          out.loss.textContent = ((samples.length - ok.length) / samples.length * 100).toFixed(0);
          draw(samples);
        }
      });
      setMsg('Done: ' + r.sent + ' requests, ' + r.lost + ' lost.');
      rating.textContent = rate(r.median, r.jitter);
      btn.textContent = 'Restart Test';
    } catch (e) {
      btn.textContent = 'Start Test';
      if (e && e.code === 'aborted') setMsg('Test stopped.');
      else setMsg(ERR[e && e.code] || ERR.network, true);
    } finally {
      NSC.state.testing = false;
      document.documentElement.classList.remove('is-testing');
      document.dispatchEvent(new CustomEvent('nsc:test-end'));
    }
  }

  btn.addEventListener('click', run);
})();
