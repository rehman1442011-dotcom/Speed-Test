/* Runs in <head> before first paint so the chosen theme never flashes. */
(function () {
  var t = null;
  try { t = localStorage.getItem('nsc.theme'); } catch (e) { /* storage blocked */ }
  if (t !== 'light' && t !== 'dark') {
    t = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  document.documentElement.setAttribute('data-theme', t);
})();
