/*! NetSpeedCheck ad loader. Ads never load or refresh while a speed test is running. */
(function () {
  'use strict';

  var ads = (window.NSC_CONFIG || {}).ads || {};
  if (ads.mode !== 'adsense' || !ads.adsenseClient) return; // placeholder/off modes need no script

  var loaded = false;

  function inject() {
    if (loaded) return;
    loaded = true;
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
  }

  function whenIdle() {
    var go = function () {
      if (window.NSC && window.NSC.state && window.NSC.state.testing) {
        document.addEventListener('nsc:test-end', function once() {
          document.removeEventListener('nsc:test-end', once);
          setTimeout(inject, 1500);
        });
      } else { inject(); }
    };
    if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 4000 }); else setTimeout(go, 2500);
  }

  if (document.readyState === 'complete') whenIdle(); else window.addEventListener('load', whenIdle);
})();
