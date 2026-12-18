#!/usr/bin/env node
/**
 * NetSpeedCheck static site generator (zero dependencies, Node >= 18).
 *
 *   node tools/build.js [--out dist] [--config path/to/config.json]
 *
 * Inputs : site.config.json (+ optional site.config.local.json), src/pages/*.html,
 *          src/blog/*.html, public/** (static assets)
 * Output : dist/ — plain static files ready for any host:
 *          HTML pages, assets, config.js, sitemap.xml, robots.txt, _headers, 404.html
 * Env    : SITE_URL overrides siteUrl (handy for staging builds).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Normal layout: this file is tools/build.js. Flat layout (for uploaders without folder support):
// every file sits in one directory with "__" in place of "/" (src__pages__index.html -> src/pages/index.html).
// In that case the folder tree is rebuilt in .flat-work/ before building. Output always goes to PROJECT/dist.
const FLAT = fs.existsSync(path.join(__dirname, 'src__pages__index.html'));
const PROJECT = FLAT ? __dirname : path.resolve(__dirname, '..');
const ROOT = FLAT ? path.join(PROJECT, '.flat-work') : PROJECT;
if (FLAT) {
  fs.rmSync(ROOT, { recursive: true, force: true });
  for (const name of fs.readdirSync(PROJECT)) {
    if (!name.includes('__') || !fs.statSync(path.join(PROJECT, name)).isFile()) continue;
    const dest = path.join(ROOT, ...name.split('__'));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(PROJECT, name), dest);
  }
}
const argv = process.argv.slice(2);
const arg = (name, def) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : def; };
const OUT = path.resolve(PROJECT, arg('--out', 'dist'));

/* ------------------------------------------------------------------ config */
function deepMerge(a, b) {
  for (const k of Object.keys(b)) {
    if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object') deepMerge(a[k], b[k]);
    else a[k] = b[k];
  }
  return a;
}
const readJSON = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const cfgFile = path.resolve(PROJECT, arg('--config', 'site.config.json'));
const CFG = readJSON(cfgFile);
const localFile = path.join(PROJECT, 'site.config.local.json');
if (!arg('--config') && fs.existsSync(localFile)) deepMerge(CFG, readJSON(localFile));
if (process.env.SITE_URL) CFG.siteUrl = process.env.SITE_URL;
CFG.siteUrl = CFG.siteUrl.replace(/\/+$/, '');
const BUILD_DATE = new Date().toISOString().slice(0, 10);

/* ----------------------------------------------------------------- helpers */
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fail = (msg) => { console.error('\n[build] ERROR: ' + msg); process.exit(1); };
const rd = (f) => fs.readFileSync(f, 'utf8');
function walk(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p, base) : [path.relative(base, p).split(path.sep).join('/')];
  });
}
function copyDir(src, dest) {
  for (const rel of walk(src)) {
    const to = path.join(dest, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(src, rel), to);
  }
}
const fmtDate = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
const origin = (u) => { try { return new URL(u).origin; } catch (_) { return null; } };

/** Front matter: {{meta}} { json } {{/meta}} followed by the HTML body. */
function parseSource(file) {
  const raw = rd(file);
  const m = raw.match(/^\s*\{\{meta\}\}([\s\S]*?)\{\{\/meta\}\}\s*/);
  if (!m) fail(`${path.relative(ROOT, file)} is missing a {{meta}} ... {{/meta}} block`);
  let meta;
  try { meta = JSON.parse(m[1]); } catch (e) { fail(`Invalid JSON meta in ${path.relative(ROOT, file)}: ${e.message}`); }
  return { meta, body: raw.slice(m[0].length), file };
}

/* ----------------------------------------------------------------- assets */
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
copyDir(path.join(ROOT, 'public'), OUT);

const assetV = {};
function v(rel) { // cache-busting hash from file content
  if (!assetV[rel]) assetV[rel] = crypto.createHash('md5').update(fs.readFileSync(path.join(OUT, rel))).digest('hex').slice(0, 8);
  return `/${rel}?v=${assetV[rel]}`;
}

// Public runtime config: contains NO secrets (AdSense publisher IDs and form endpoints are public by design).
const publicConfig = {
  name: CFG.name, siteUrl: CFG.siteUrl, contactEmail: CFG.contactEmail,
  contactFormEndpoint: CFG.contactFormEndpoint || '',
  speedTest: CFG.speedTest, ipLookup: CFG.ipLookup,
  ads: { mode: CFG.ads.mode, adsenseClient: CFG.ads.adsenseClient || '', custom: CFG.ads.mode === 'custom' ? CFG.ads.custom : undefined }
};
fs.writeFileSync(path.join(OUT, 'assets/js/config.js'), 'window.NSC_CONFIG = ' + JSON.stringify(publicConfig, null, 2) + ';\n');

const FEATURE_SCRIPTS = {
  tools: ['speedtest-engine.js', 'connection.js'],
  speedtest: ['speedtest-engine.js', 'speedtest-ui.js', 'connection.js'],
  ping: ['speedtest-engine.js', 'ping-ui.js', 'connection.js'],
  contact: ['contact.js']
};

/* -------------------------------------------------------------------- ads */
const AD_LABEL = { header: 'Header banner · 728×90 / 320×100', sidebar: 'Sidebar · 300×250', content: 'In-content · 336×280', footer: 'Footer banner · 728×90 / 320×100' };
if (CFG.ads.mode === 'custom') {
  const units = (CFG.ads.custom || {}).units;
  if (!Array.isArray(units) || !units.length) fail('ads.mode "custom" needs ads.custom.units in site.config.json');
  units.forEach((u) => { if (!u.key || !u.width || !u.height || !Array.isArray(u.slots) || !/^https:\/\//.test(u.scriptSrc || '')) fail('Each ads.custom unit needs key, width, height, slots[] and an https scriptSrc'); });
}

function ad(slot) {
  const mode = CFG.ads.mode;
  if (mode === 'off') return '';
  if (mode === 'custom') {
    if (!CFG.ads.custom.units.some((u) => u.slots.includes(slot))) return '';
    // Starts hidden; ads.js reveals it (and reserves its exact size) only if a unit fits this screen width.
    return `<aside class="ad-slot ad-${slot} ad-custom" aria-label="Advertisement" data-ad="${slot}" hidden><span class="ad-label">Advertisement</span><div class="ad-frame-wrap" data-ad-wrap></div></aside>`;
  }
  let inner;
  if (mode === 'adsense') {
    const id = CFG.ads.slots[slot];
    if (!CFG.ads.adsenseClient || !id) return '';
    inner = `<ins class="adsbygoogle" data-ad-client="${esc(CFG.ads.adsenseClient)}" data-ad-slot="${esc(id)}" data-ad-format="auto" data-full-width-responsive="true"></ins>`;
  } else {
    inner = `<div class="ad-box">Ad placeholder · ${AD_LABEL[slot]}</div>`;
  }
  return `<aside class="ad-slot ad-${slot}" aria-label="Advertisement" data-ad="${slot}"><span class="ad-label">Advertisement</span>${inner}</aside>`;
}

/* ------------------------------------------------------------------ widgets */
const PILL = '<span class="pill" data-conn-pill><span class="dot" aria-hidden="true"></span><span>Online</span></span>';

function speedtestWidget() {
  return `<section class="st-card" data-speedtest aria-label="Internet speed test" data-state="idle">
  <div class="st-top">
    <div class="st-server">
      <span>Server: <span data-server-label>Connecting on start</span></span>
      <span data-server-row hidden><label class="sr-only" for="server-select">Choose test server</label><select id="server-select" data-server></select></span>
    </div>
    ${PILL}
  </div>
  <div class="gauge">
    <svg class="gauge-svg" viewBox="0 0 300 300" aria-hidden="true" focusable="false">
      <defs><linearGradient id="gaugeGrad" x1="0" y1="1" x2="1" y2="0"><stop offset="0" class="stop-a"/><stop offset="1" class="stop-b"/></linearGradient></defs>
      <path class="gauge-track" data-gauge-track d=""/>
      <path class="gauge-fill" data-gauge-fill d="" pathLength="100" stroke-dasharray="0 100"/>
      <g data-gauge-ticks></g>
      <g class="gauge-needle" data-needle transform="rotate(135 150 150)"><line x1="262" y1="150" x2="286" y2="150"/></g>
    </svg>
    <div class="gauge-center">
      <div class="gauge-phase" data-phase>Ready</div>
      <div class="gauge-value" data-value>0.00</div>
      <div class="gauge-unit" data-unit>Mbps</div>
    </div>
  </div>
  <div class="progress" role="progressbar" aria-label="Test progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" data-barwrap><div class="progress-bar" data-bar></div></div>
  <p class="st-message" role="status" aria-live="polite" data-message></p>
  <div class="st-actions">
    <button type="button" class="btn btn-primary btn-lg" data-start>Start Test</button>
    <button type="button" class="btn btn-ghost" data-copy hidden>Copy result</button>
  </div>
  <div class="tiles">
    <div class="tile tile-dl" data-tile="download"><span class="tile-label">Download</span><strong data-res="download">—</strong><span class="u">Mbps</span></div>
    <div class="tile tile-ul" data-tile="upload"><span class="tile-label">Upload</span><strong data-res="upload">—</strong><span class="u">Mbps</span></div>
    <div class="tile" data-tile="ping"><span class="tile-label">Ping</span><strong data-res="ping">—</strong><span class="u">ms</span></div>
    <div class="tile" data-tile="jitter"><span class="tile-label">Jitter</span><strong data-res="jitter">—</strong><span class="u">ms</span></div>
  </div>
  <div class="st-suit" data-suitability hidden><h2>What this connection supports</h2><ul class="chips"></ul></div>
  <p class="st-foot" data-datausage></p>
  <p class="st-foot">The test downloads and uploads real data for about 20 seconds, which can use several hundred MB on fast connections.</p>
</section>`;
}

function toolsWidget() {
  return `<div class="card-grid cols-3" data-tools>
  <section class="info-card" aria-labelledby="t-ip"><h3 id="t-ip">Your IP address</h3>
    <dl class="kv"><dt>Public IP</dt><dd data-ip>Checking…</dd><dt>ISP</dt><dd data-isp>Checking…</dd><dt>Location</dt><dd data-loc>Checking…</dd></dl>
    <button type="button" class="btn btn-ghost" data-refresh-ip>Refresh</button>
    <p class="note">Looked up from your browser through Cloudflare, with ipwho.is as a fallback. Location is approximate and based on your IP only.</p></section>
  <section class="info-card" aria-labelledby="t-conn"><h3 id="t-conn">Connection status</h3>
    <dl class="kv"><dt>Browser</dt><dd data-online>Checking…</dd><dt>Reachability</dt><dd data-reach>Not checked yet</dd></dl>
    <button type="button" class="btn btn-ghost" data-check-conn>Check now</button>
    <p class="note">“Check now” sends a real request to the test server to confirm the internet is actually reachable.</p></section>
  <section class="info-card" aria-labelledby="t-wifi"><h3 id="t-wifi">Network information</h3>
    <dl class="kv"><dt>Type</dt><dd data-nettype>…</dd><dt>Effective</dt><dd data-effective>…</dd><dt>Downlink</dt><dd data-downlink>…</dd><dt>RTT</dt><dd data-rtt>…</dd><dt>Data saver</dt><dd data-savedata>…</dd></dl>
    <p class="note">Only Chromium-based browsers share these values, and only roughly. No website can read your Wi-Fi name, password, signal strength or channel; that is blocked for privacy.</p></section>
</div>`;
}

function pingWidget() {
  return `<section class="st-card" data-pingtest aria-label="Ping test">
  <div class="st-top"><span>Server: <span data-server-label>Connecting on start</span></span>${PILL}</div>
  <div class="big-ms" aria-live="off"><strong data-p="current">—</strong> <span class="muted">ms</span></div>
  <svg class="ping-chart" data-chart viewBox="0 0 600 160" role="img" aria-label="Live ping chart">
    <defs><linearGradient id="pingGrad" x1="0" y1="0" x2="1" y2="0"><stop offset="0" class="stop-a"/><stop offset="1" class="stop-b"/></linearGradient></defs>
    <line class="grid" x1="8" x2="592" y1="152" y2="152"/><line class="grid" x1="8" x2="592" y1="80" y2="80" stroke-dasharray="4 4"/>
    <text x="12" y="16" data-ymax>50 ms</text><path class="line" data-line d=""/><g data-dots></g>
  </svg>
  <div class="progress" aria-hidden="true"><div class="progress-bar" data-bar></div></div>
  <p class="st-message" role="status" aria-live="polite" data-message></p>
  <div class="st-actions"><button type="button" class="btn btn-primary btn-lg" data-start>Start Test</button></div>
  <p class="st-message" data-rating></p>
  <div class="tiles ping-tiles">
    <div class="tile"><span class="tile-label">Min</span><strong data-p="min">—</strong><span class="u">ms</span></div>
    <div class="tile"><span class="tile-label">Average</span><strong data-p="avg">—</strong><span class="u">ms</span></div>
    <div class="tile"><span class="tile-label">Max</span><strong data-p="max">—</strong><span class="u">ms</span></div>
    <div class="tile"><span class="tile-label">Jitter</span><strong data-p="jitter">—</strong><span class="u">ms</span></div>
    <div class="tile"><span class="tile-label">Loss</span><strong data-p="loss">—</strong><span class="u">%</span></div>
  </div>
  <p class="st-foot">Latency is measured with small HTTPS requests (not ICMP ping), so it includes a little server and browser overhead.</p>
</section>`;
}

function historyWidget() {
  return `<section class="card" data-history aria-labelledby="hist-h">
  <div class="hist-head"><h2 id="hist-h">Your recent results</h2><button type="button" class="btn btn-ghost" data-history-clear hidden>Clear history</button></div>
  <p class="muted" data-history-empty>No results yet. Run a test and it will appear here. Results are stored only in this browser.</p>
  <div class="table-wrap"><table hidden><thead><tr><th>Date</th><th>Down (Mbps)</th><th>Up (Mbps)</th><th>Ping (ms)</th><th>Jitter (ms)</th></tr></thead><tbody></tbody></table></div>
</section>`;
}

function contactWidget() {
  return `<form class="form" data-contact-form novalidate>
  <div class="field"><label for="c-name">Your name</label><input id="c-name" name="name" type="text" autocomplete="name" required maxlength="100"></div>
  <div class="field"><label for="c-email">Email address</label><input id="c-email" name="email" type="email" autocomplete="email" required maxlength="150"></div>
  <div class="field"><label for="c-subject">Subject</label><input id="c-subject" name="subject" type="text" required maxlength="150"></div>
  <div class="field"><label for="c-message">Message</label><textarea id="c-message" name="message" required maxlength="3000"></textarea></div>
  <div class="hp" aria-hidden="true"><label>Leave this empty<input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
  <button type="submit" class="btn btn-primary">Send message</button>
  <p class="form-status" role="status" aria-live="polite" data-form-status></p>
</form>`;
}

/* --------------------------------------------------------------------- blog */
const catBySlug = Object.fromEntries(CFG.blogCategories.map((c) => [c.slug, c]));
const posts = fs.readdirSync(path.join(ROOT, 'src/blog'))
  .filter((f) => f.endsWith('.html') && !f.startsWith('_'))
  .map((f) => parseSource(path.join(ROOT, 'src/blog', f)))
  .map((p) => {
    const m = p.meta;
    for (const k of ['slug', 'title', 'description', 'category', 'date']) if (!m[k]) fail(`Blog post ${path.basename(p.file)} needs "${k}" in its meta`);
    if (!catBySlug[m.category]) fail(`Blog post ${m.slug}: unknown category "${m.category}" (see blogCategories in site.config.json)`);
    m.modified = m.modified || m.date;
    m.path = `/blog/${m.slug}/`;
    m.minutes = Math.max(1, Math.round(p.body.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length / 220));
    return p;
  })
  .sort((a, b) => b.meta.date.localeCompare(a.meta.date));

function postCard(m) {
  return `<article class="card post-card"><a class="badge" href="/blog/category/${m.category}/">${esc(catBySlug[m.category].name)}</a>
  <h3><a href="${m.path}">${esc(m.title)}</a></h3><p>${esc(m.description)}</p>
  <span class="muted">${fmtDate(m.date)} · ${m.minutes} min read</span></article>`;
}
const catNav = (current) => `<nav class="cat-nav" aria-label="Blog categories"><a href="/blog/"${!current ? ' aria-current="page"' : ''}>All</a>` +
  CFG.blogCategories.map((c) => `<a href="/blog/category/${c.slug}/"${current === c.slug ? ' aria-current="page"' : ''}>${esc(c.name)}</a>`).join('') + '</nav>';

/* --------------------------------------------------------------- page chrome */
const ICON = {
  sun: '<svg class="i-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  moon: '<svg class="i-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>'
};

function header(current) {
  const links = CFG.nav.map((n) => {
    const active = current === n.href || (n.href !== '/' && current.startsWith(n.href));
    return `<a href="${n.href}"${active ? ' aria-current="page"' : ''}>${esc(n.label)}</a>`;
  }).join('');
  return `<header class="site-header"><div class="container nav-wrap">
  <a class="brand" href="/"><img src="/assets/img/logo.svg" width="32" height="32" alt="">${esc(CFG.name)}</a>
  <nav class="nav" id="site-nav" data-nav aria-label="Main">${links}</nav>
  <button type="button" class="icon-btn theme-toggle" data-theme-toggle aria-label="Toggle theme" aria-pressed="false">${ICON.sun}${ICON.moon}</button>
  <button type="button" class="icon-btn nav-toggle" data-nav-toggle aria-label="Menu" aria-expanded="false" aria-controls="site-nav">${ICON.menu}</button>
</div></header>`;
}

function footer() {
  const cats = CFG.blogCategories.map((c) => `<li><a href="/blog/category/${c.slug}/">${esc(c.name)}</a></li>`).join('');
  return `<footer class="site-footer"><div class="container">
  <div class="footer-grid">
    <div><a class="brand" href="/"><img src="/assets/img/logo.svg" width="32" height="32" alt="">${esc(CFG.name)}</a>
      <p class="muted">${esc(CFG.tagline)}. We measure real download, upload, ping and jitter against a global network, with no fake numbers and no sign-up.</p></div>
    <div><h2>Tools</h2><ul><li><a href="/speed-test/">Internet Speed Test</a></li><li><a href="/ping-test/">Ping Test</a></li><li><a href="/wifi-speed-guide/">WiFi Speed Guide</a></li></ul></div>
    <div><h2>Blog</h2><ul><li><a href="/blog/">All articles</a></li>${cats}</ul></div>
    <div><h2>Company</h2><ul><li><a href="/about/">About Us</a></li><li><a href="/contact/">Contact Us</a></li><li><a href="/privacy-policy/">Privacy Policy</a></li><li><a href="/terms/">Terms &amp; Conditions</a></li></ul></div>
  </div>
  <div class="footer-bottom"><span>© ${new Date().getFullYear()} ${esc(CFG.name)}. All rights reserved.</span><span>Measured in Mbps (megabits per second).</span></div>
</div></footer>`;
}

function breadcrumbs(crumbs) {
  return `<nav class="breadcrumbs" aria-label="Breadcrumb"><ol>${crumbs.map((c, i) =>
    i === crumbs.length - 1 ? `<li aria-current="page">${esc(c[0])}</li>` : `<li><a href="${c[1]}">${esc(c[0])}</a></li>`).join('')}</ol></nav>`;
}

function sidebar() {
  const latest = posts.slice(0, 3).map((p) => `<li><a href="${p.meta.path}">${esc(p.meta.title)}</a></li>`).join('');
  return `<aside class="sidebar" aria-label="Sidebar"><div class="sidebar-sticky">
  ${ad('sidebar')}
  <section class="card"><h2 class="side-h">Test your speed</h2><p class="muted">Measure download, upload, ping and jitter in about 30 seconds.</p><a class="btn btn-primary" href="/speed-test/">Start the test</a></section>
  <section class="card"><h2 class="side-h">Latest articles</h2><ul class="side-list">${latest}</ul></section>
</div></aside>`;
}

/* -------------------------------------------------------------- token engine */
function renderTokens(html, ctx) {
  return html.replace(/\{\{\s*([a-z][a-z0-9_.:-]*)\s*\}\}/gi, (m, key) => {
    switch (key) {
      case 'widget:speedtest': return speedtestWidget();
      case 'widget:tools': return toolsWidget();
      case 'widget:ping': return pingWidget();
      case 'widget:history': return historyWidget();
      case 'widget:contact': return contactWidget();
      case 'ad:header': case 'ad:sidebar': case 'ad:content': case 'ad:footer': return ad(key.split(':')[1]);
      case 'faq': return faqHtml(ctx.meta.faq);
      case 'blog:latest': return `<div class="card-grid cols-3">${posts.slice(0, 3).map((p) => postCard(p.meta)).join('')}</div>`;
      case 'site.name': return esc(CFG.name);
      case 'site.url': return esc(CFG.siteUrl);
      case 'site.email': return esc(CFG.contactEmail);
      case 'year': return String(new Date().getFullYear());
      default: fail(`Unknown token {{${key}}} in ${ctx.meta.path}`);
    }
  });
}
function faqHtml(faq) {
  if (!faq || !faq.length) return '';
  return `<div class="faq">${faq.map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('')}</div>`;
}

/* --------------------------------------------------------------- structured data */
function schemaGraph(meta, url, crumbs) {
  const site = CFG.siteUrl;
  const g = [
    { '@type': 'Organization', '@id': site + '/#org', name: CFG.name, url: site + '/', logo: { '@type': 'ImageObject', url: site + '/assets/img/logo-512.png', width: 512, height: 512 } },
    { '@type': 'WebSite', '@id': site + '/#website', url: site + '/', name: CFG.name, description: CFG.tagline, inLanguage: CFG.language, publisher: { '@id': site + '/#org' } },
    { '@type': meta.webPageType || 'WebPage', '@id': url + '#webpage', url, name: meta.title, description: meta.description, isPartOf: { '@id': site + '/#website' }, inLanguage: CFG.language }
  ];
  if (crumbs && crumbs.length > 1) {
    g.push({ '@type': 'BreadcrumbList', itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c[0], item: site + c[1] })) });
  }
  if ((meta.schema || []).includes('WebApplication')) {
    g.push({ '@type': 'WebApplication', name: CFG.name + ' Internet Speed Test', url, description: meta.description, applicationCategory: 'UtilitiesApplication', operatingSystem: 'Any (modern web browser)', browserRequirements: 'Requires JavaScript', offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, publisher: { '@id': site + '/#org' } });
  }
  if (meta.faq && meta.faq.length) {
    g.push({ '@type': 'FAQPage', mainEntity: meta.faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) });
  }
  if (meta.article) {
    g.push({ '@type': 'Article', headline: meta.title, description: meta.description, datePublished: meta.date, dateModified: meta.modified, mainEntityOfPage: url,
      image: [site + (meta.image || '/assets/img/og-image.png')], author: { '@type': 'Organization', name: CFG.name + ' Team', url: site + '/about/' }, publisher: { '@id': site + '/#org' }, articleSection: catBySlug[meta.category].name });
  }
  return { '@context': 'https://schema.org', '@graph': g };
}

/* ---------------------------------------------------------------- page shell */
const rendered = []; // { path, meta, outFile }

function shell(meta, inner, crumbs) {
  const url = CFG.siteUrl + meta.path;
  const withBrand = `${meta.title} | ${CFG.name}`;
  const fullTitle = meta.rawTitle || withBrand.length > 65 ? meta.title : withBrand; // keep <title> short enough for search results
  const image = CFG.siteUrl + (meta.image || '/assets/img/og-image.png');
  const features = new Set(meta.features || []);
  const scripts = ['config.js', 'app.js'];
  for (const f of features) for (const s of FEATURE_SCRIPTS[f] || fail(`Unknown feature "${f}" in ${meta.path}`)) if (!scripts.includes(s)) scripts.push(s);
  scripts.push('ads.js');
  const preconnect = (features.has('speedtest') || features.has('ping') || features.has('tools'))
    ? [...new Set(CFG.speedTest.servers.map((s) => origin(s.url)).filter(Boolean))].map((o) => `<link rel="preconnect" href="${o}" crossorigin>`).join('\n') : '';
  const robots = meta.noindex ? 'noindex, follow' : 'index, follow, max-image-preview:large';
  const adsense = CFG.ads.mode === 'adsense' ? '<link rel="preconnect" href="https://pagead2.googlesyndication.com" crossorigin>'
    : CFG.ads.mode === 'custom' ? [...new Set(CFG.ads.custom.units.map((u) => origin(u.scriptSrc)))].map((o) => `<link rel="preconnect" href="${o}" crossorigin>`).join('\n') : '';

  return `<!doctype html>
<html lang="${CFG.language}" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(meta.description)}">
<meta name="robots" content="${robots}">
<link rel="canonical" href="${url}">
<meta name="theme-color" content="${CFG.themeColor}">
<meta property="og:type" content="${meta.article ? 'article' : 'website'}">
<meta property="og:site_name" content="${esc(CFG.name)}">
<meta property="og:title" content="${esc(fullTitle)}">
<meta property="og:description" content="${esc(meta.description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(CFG.name)} — free internet speed test">
<meta property="og:locale" content="en_US">${meta.article ? `
<meta property="article:published_time" content="${meta.date}">
<meta property="article:modified_time" content="${meta.modified}">
<meta property="article:section" content="${esc(catBySlug[meta.category].name)}">` : ''}
<meta name="twitter:card" content="summary_large_image">${CFG.twitterHandle ? `\n<meta name="twitter:site" content="@${esc(CFG.twitterHandle.replace(/^@/, ''))}">` : ''}
<meta name="twitter:title" content="${esc(fullTitle)}">
<meta name="twitter:description" content="${esc(meta.description)}">
<meta name="twitter:image" content="${image}">
<link rel="icon" href="/assets/img/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/assets/img/apple-touch-icon.png">
${preconnect}
${adsense}
<script src="/assets/js/theme-init.js"></script>
<link rel="stylesheet" href="${v('assets/css/style.css')}">
<script type="application/ld+json">${JSON.stringify(schemaGraph(meta, url, crumbs))}</script>
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
${header(meta.path)}
<div class="container">${ad('header')}</div>
<main id="main">
${inner}
</main>
<div class="container">${ad('footer')}</div>
${footer()}
${scripts.map((s) => `<script src="${v('assets/js/' + s)}" defer></script>`).join('\n')}
</body>
</html>
`;
}

/** meta.noAds removes every ad slot from a page; meta.adSlots keeps only the listed slots. */
function applyAdRules(html, meta) {
  if (!meta.noAds && !meta.adSlots) return html;
  const keep = new Set(meta.noAds ? [] : meta.adSlots);
  return html.replace(/<aside class="ad-slot ad-(\w+)[^>]*>[\s\S]*?<\/aside>/g, (m, slot) => (keep.has(slot) ? m : ''));
}

function emit(meta, inner, crumbs) {
  if (!meta.path || !meta.title || !meta.description) fail(`Page is missing path/title/description: ${JSON.stringify(meta.path || meta.title)}`);
  const html = applyAdRules(shell(meta, inner, crumbs), meta);
  const outFile = meta.path.endsWith('.html') ? meta.path.slice(1) : path.posix.join(meta.path.slice(1), 'index.html');
  const full = path.join(OUT, outFile);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, html);
  rendered.push({ path: meta.path, meta, outFile, html });
}

/* ----------------------------------------------------------------- build pages */
function layoutPage(meta, body) {
  const crumbs = meta.path === '/' ? null : (meta.crumbs || [['Home', '/'], [meta.crumbTitle || meta.title, meta.path]]);
  const content = renderTokens(body, { meta });
  if (meta.layout === 'home') return [content, crumbs];
  if (meta.layout === 'sidebar') {
    return [`<div class="container page-grid has-sidebar"><div class="main-col">${crumbs ? breadcrumbs(crumbs) : ''}${content}</div>${sidebar()}</div>`, crumbs];
  }
  return [`<div class="container">${breadcrumbs(crumbs)}<article class="prose page-body">${content}</article></div>`, crumbs];
}

for (const f of fs.readdirSync(path.join(ROOT, 'src/pages')).filter((x) => x.endsWith('.html'))) {
  const { meta, body } = parseSource(path.join(ROOT, 'src/pages', f));
  meta.layout = meta.layout || 'page';
  const [inner, crumbs] = layoutPage(meta, body);
  emit(meta, inner, crumbs);
}

/* blog index + categories */
const blogHero = (title, lead) => `<header class="hero"><h1>${title}</h1><p class="lead">${lead}</p></header>`;
{
  const crumbs = [['Home', '/'], ['Blog', '/blog/']];
  emit({
    path: '/blog/', title: 'Internet Speed & WiFi Blog', description: 'Guides and explainers on internet speed, ping, jitter, WiFi problems and how to get a faster connection at home.',
    priority: '0.7', changefreq: 'weekly', modified: posts[0] ? posts[0].meta.modified : BUILD_DATE
  }, `<div class="container page-grid has-sidebar"><div class="main-col">${breadcrumbs(crumbs)}${blogHero('The <span class="grad-text">NetSpeedCheck</span> Blog', 'Plain-English guides to internet speed, latency and WiFi.')}${catNav(null)}<div class="card-grid">${posts.map((p) => postCard(p.meta)).join('')}</div>${ad('content')}</div>${sidebar()}</div>`, crumbs);
}

for (const c of CFG.blogCategories) {
  const list = posts.filter((p) => p.meta.category === c.slug);
  const crumbs = [['Home', '/'], ['Blog', '/blog/'], [c.name, `/blog/category/${c.slug}/`]];
  emit({
    path: `/blog/category/${c.slug}/`, title: `${c.name} Articles`, description: `${c.description} Browse all ${c.name.toLowerCase()} articles from ${CFG.name}.`,
    priority: '0.5', changefreq: 'weekly', modified: list[0] ? list[0].meta.modified : BUILD_DATE
  }, `<div class="container page-grid has-sidebar"><div class="main-col">${breadcrumbs(crumbs)}${blogHero(esc(c.name), esc(c.description))}${catNav(c.slug)}<div class="card-grid">${list.map((p) => postCard(p.meta)).join('') || '<p class="muted">No articles yet.</p>'}</div></div>${sidebar()}</div>`, crumbs);
}

/* blog posts */
for (const p of posts) {
  const m = p.meta;
  m.article = true;
  m.features = m.features || [];
  const cat = catBySlug[m.category];
  const crumbs = [['Home', '/'], ['Blog', '/blog/'], [cat.name, `/blog/category/${cat.slug}/`], [m.title, m.path]];

  let body = p.body;
  const heads = [...body.matchAll(/<h2 id="([^"]+)"[^>]*>([\s\S]*?)<\/h2>/g)].map((h) => [h[1], h[2].replace(/<[^>]+>/g, '')]);
  if (!body.includes('{{ad:content}}')) { // auto-place one in-content ad before the 3rd section heading
    const idx = [...body.matchAll(/<h2[ >]/g)][2];
    body = idx ? body.slice(0, idx.index) + '{{ad:content}}\n' + body.slice(idx.index) : body + '\n{{ad:content}}';
  }
  const toc = heads.length > 2 ? `<nav class="toc" aria-label="Table of contents"><strong>In this article</strong><ol>${heads.map((h) => `<li><a href="#${h[0]}">${esc(h[1])}</a></li>`).join('')}</ol></nav>` : '';
  const related = posts.filter((x) => x !== p).sort((a, b) => (b.meta.category === m.category) - (a.meta.category === m.category)).slice(0, 2);
  const inner = `<div class="container page-grid has-sidebar"><div class="main-col">${breadcrumbs(crumbs)}
<article class="prose" itemscope itemtype="https://schema.org/Article">
<a class="badge" href="/blog/category/${cat.slug}/">${esc(cat.name)}</a>
<h1 itemprop="headline">${esc(m.title)}</h1>
<div class="post-meta"><span>By ${esc(CFG.name)} Team</span><span>Published <time datetime="${m.date}">${fmtDate(m.date)}</time></span>${m.modified !== m.date ? `<span>Updated <time datetime="${m.modified}">${fmtDate(m.modified)}</time></span>` : ''}<span>${m.minutes} min read</span></div>
${toc}
${renderTokens(body, { meta: m })}
</article>
<section class="cta-band"><h2>Check your own speed</h2><p>See how your connection compares. It takes about 30 seconds.</p><a class="btn" href="/speed-test/">Run the speed test</a></section>
<section aria-labelledby="rel-h"><h2 id="rel-h">Related articles</h2><div class="card-grid">${related.map((r) => postCard(r.meta)).join('')}</div></section>
</div>${sidebar()}</div>`;
  emit(Object.assign({ priority: '0.6', changefreq: 'monthly' }, m), inner, crumbs);
}

/* 404 */
emit({
  path: '/404.html', title: 'Page not found', description: 'The page you are looking for does not exist. Run a free internet speed test or browse our guides.', noindex: true, noAds: true, layout: 'page'
}, `<div class="container"><article class="prose page-body"><h1>Page not found</h1><p>Sorry, we could not find that page. It may have moved or never existed.</p><p><a class="btn btn-primary" href="/speed-test/">Run a speed test</a> <a class="btn btn-ghost" href="/blog/">Read the blog</a></p></article></div>`, null);

/* ---------------------------------------------------- sitemap, robots, headers */
const indexable = rendered.filter((r) => !r.meta.noindex).sort((a, b) => a.path.localeCompare(b.path));
const mtimeOf = (r) => r.meta.modified || BUILD_DATE;
fs.writeFileSync(path.join(OUT, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
  indexable.map((r) => `  <url>\n    <loc>${esc(CFG.siteUrl + r.path)}</loc>\n    <lastmod>${mtimeOf(r)}</lastmod>\n    <changefreq>${r.meta.changefreq || 'monthly'}</changefreq>\n    <priority>${r.meta.priority || (r.path === '/' ? '1.0' : '0.5')}</priority>\n  </url>`).join('\n') +
  `\n</urlset>\n`);
fs.writeFileSync(path.join(OUT, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /404.html\n\nSitemap: ${CFG.siteUrl}/sitemap.xml\n`);

// _headers is understood by Netlify and Cloudflare Pages. Other hosts: see deploy/ examples.
const connectSrc = new Set(["'self'", 'https://speed.cloudflare.com', 'https://ipwho.is']);
CFG.speedTest.servers.forEach((s) => { const o = origin(s.url); if (o) connectSrc.add(o); });
if (CFG.contactFormEndpoint) connectSrc.add(origin(CFG.contactFormEndpoint));
const csp = (CFG.ads.mode === 'adsense' || CFG.ads.mode === 'custom') ? '' :
  `  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src ${[...connectSrc].join(' ')}; base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'self'\n`;
fs.writeFileSync(path.join(OUT, '_headers'),
  `/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  X-Frame-Options: SAMEORIGIN\n  Permissions-Policy: camera=(), microphone=(), geolocation=()\n  Strict-Transport-Security: max-age=31536000; includeSubDomains\n${csp}\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n`);

/* ------------------------------------------------------------ link validation */
const known = new Set(rendered.map((r) => r.path));
walk(OUT).forEach((f) => known.add('/' + f));
let broken = 0;
for (const r of rendered) {
  for (const m of r.html.matchAll(/(?:href|src)="(\/[^"#?]*)(?:[?#][^"]*)?"/g)) {
    if (!known.has(m[1])) { console.warn(`[build] broken link on ${r.path}: ${m[1]}`); broken++; }
  }
  const titles = rendered.filter((x) => x.meta.title === r.meta.title);
  if (titles.length > 1) { console.warn(`[build] duplicate title: ${r.meta.title}`); }
  if (r.meta.description.length > 170) console.warn(`[build] long description (${r.meta.description.length}) on ${r.path}`);
}
if (broken) fail(`${broken} broken internal link(s)`);

console.log(`[build] ${rendered.length} pages (${posts.length} blog posts) -> ${path.relative(process.cwd(), OUT) || '.'}`);
console.log(`[build] site URL: ${CFG.siteUrl} | ads mode: ${CFG.ads.mode} | servers: ${CFG.speedTest.servers.map((s) => s.id).join(', ')}`);
