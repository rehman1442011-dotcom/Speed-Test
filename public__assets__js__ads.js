/*! NetSpeedCheck ad loader.
 * Modes (site.config.json -> ads.mode): placeholder / off need no script; "adsense" and "custom" are handled here.
 * Rules: ads start loading only after the page has fully loaded and the browser is idle, never while a
 * speed test is running, and are never refreshed by this site. Slot sizes are reserved up front (no layout shift).
 */
(function () {
  'use strict';

  var ads = (window.NSC_CONFIG || {}).ads || {};

  /** Run `job` once the page is loaded and idle, and not during a speed test. */
  function whenSafe(job) {
    var attempt = function () {
      if (window.NSC && window.NSC.state && window.NSC.state.testing) {
        document.addEventListener('nsc:test-end', function once() {
          document.removeEventListener('nsc:test-end', once);
          setTimeout(job, 1500);
        });
      } else { job(); }
    };
    var idle = function () {
      if ('requestIdleCallback' in window) requestIdleCallback(attempt, { timeout: 4000 }); else setTimeout(attempt, 2500);
    };
    if (document.readyState === 'complete') idle(); else window.addEventListener('load', idle);
  }

  /* ---------- Google AdSense ---------- */
  if (ads.mode === 'adsense' && ads.adsenseClient) {
    if (!document.querySelector('ins.adsbygoogle')) return;
    whenSafe(function () {
      var s = document.createElement('script');
      s.async = true;
      s.crossOrigin = 'anonymous';
      s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + encodeURIComponent(ads.adsenseClient);
      s.onload = function () {
        Array.prototype.forEach.call(document.querySelectorAll('ins.adsbygoogle'), function () {
          try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) { /* ignore */ }
        });
      };
      document.head.appendChild(s);
    });
    return;
  }

  /* ---------- Custom banner units (ad-network snippet with atOptions + invoke script) ---------- */
  if (ads.mode !== 'custom' || !ads.custom || !ads.custom.units) return;

  var vw = window.innerWidth;
  var jobs = [];

  // 1) Right away (no network): pick the unit that fits this screen and reserve its exact size.
  Array.prototype.forEach.call(document.querySelectorAll('[data-ad-wrap]'), function (wrap) {
    var aside = wrap.parentNode;
    var slot = aside.getAttribute('data-ad');
    var unit = ads.custom.units.filter(function (u) {
      return u.slots.indexOf(slot) !== -1 && vw >= (u.minWidth || 0) && vw <= (u.maxWidth || 99999);
    })[0];
    if (!unit) return;                       // no unit fits this screen: the slot stays hidden
    wrap.style.width = unit.width + 'px';
    wrap.style.maxWidth = '100%';
    wrap.style.height = unit.height + 'px';
    aside.hidden = false;
    jobs.push({ wrap: wrap, unit: unit });
  });
  if (!jobs.length) return;

  // 2) Later: load each banner inside its own iframe. The snippet runs in the iframe's document, which
  //    keeps its document.write calls working and isolates it from this page (sandbox, no same-origin access).
  function frameDoc(u) {
    var opts = JSON.stringify({ key: u.key, format: 'iframe', height: u.height, width: u.width, params: {} });
    return '<!doctype html><html><head><meta charset="utf-8"><base target="_blank">' +
      '<style>html,body{margin:0;padding:0;overflow:hidden;background:transparent}</style></head><body>' +
      '<script>var atOptions=' + opts + ';<\/script>' +
      '<script data-cfasync="false" src="' + String(u.scriptSrc).replace(/"/g, '&quot;') + '"><\/script></body></html>';
  }

  whenSafe(function () {
    jobs.forEach(function (j) {
      var f = document.createElement('iframe');
      f.title = 'Advertisement';
      f.width = j.unit.width;
      f.height = j.unit.height;
      f.setAttribute('scrolling', 'no');
      f.setAttribute('frameborder', '0');
      if (ads.custom.sandbox !== false) {
        f.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox');
      }
      f.srcdoc = frameDoc(j.unit);
      j.wrap.appendChild(f);
    });
  });
})();
