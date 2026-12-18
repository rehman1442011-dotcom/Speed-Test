> **Flat layout.** This copy has every file in one folder so it can be uploaded without folder support. In file names, `__` stands for a folder separator (`src__pages__index.html` is `src/pages/index.html`). `npm run build` rebuilds the real tree in a temporary `.flat-work/` folder and writes the site to `dist/`, so everything below works unchanged, except that paths such as `src/blog/` are files named `src__blog__*.html`. To use GitHub Actions, create the file `.github/workflows/pages.yml` on GitHub (Add file > Create new file) and paste the contents of `github-pages-workflow.yml`.

# NetSpeedCheck

A fast, SEO-ready internet speed test website. Plain HTML, CSS and vanilla JavaScript, no runtime dependencies, no frameworks. A small zero-dependency Node script generates the static pages, so the result can be hosted anywhere.

* Real measurements only: download, upload, ping and jitter. Nothing is simulated or randomized.
* Pages: Home, Speed Test, Ping Test, WiFi Speed Guide, About, Contact, Privacy Policy, Terms, Blog (3 categories, 5 articles), 404.
* Dark and light themes, animated gauge, live progress, history in the visitor's browser.
* SEO: unique titles and descriptions, canonical URLs, Open Graph and Twitter tags, JSON-LD (Organization, WebSite, WebPage, BreadcrumbList, WebApplication, FAQPage, Article), sitemap.xml, robots.txt.
* Ads: header, sidebar, in-content and footer slots (placeholders, off, Google AdSense, or a custom ad-network banner). The site never starts loading or refreshing ads while a test is running.

---

## 1. Quick start

Requires Node.js 18 or newer. There is nothing to `npm install`.

```bash
cd netspeedcheck
npm start          # builds dist/ and serves it at http://localhost:8080
```

Other commands:

| Command | What it does |
|---|---|
| `npm run build` | Generates the whole site into `dist/` |
| `npm run serve` | Serves `dist/` locally (it applies the same security headers as production, including the CSP) |
| `npm run dev:backend` | Starts a local LibreSpeed-protocol test server on port 8787 for development (see section 4C) |

`dist/` is the deployable website. Upload its contents to any static host.

## 2. Configure the site

Everything is in `site.config.json`. Personal overrides go in `site.config.local.json` (git-ignored, deep-merged on top). `SITE_URL=https://staging.example.com npm run build` overrides the domain for one build.

| Setting | Meaning |
|---|---|
| `siteUrl` | **Set this to your real domain.** It is used for canonical URLs, Open Graph, the sitemap and structured data |
| `contactEmail` | Shown on the contact, about, privacy and terms pages |
| `contactFormEndpoint` | Optional form-backend URL (for example a Formspree form). Empty means the form opens the visitor's email app |
| `speedTest.servers` | List of test servers (section 4) |
| `speedTest.*Seconds`, `*Streams`, `graceSeconds` | Test length, parallel connections, warm-up period that is excluded from results |
| `ads` | `mode`: `placeholder`, `off` or `adsense` (section 7) |
| `blogCategories` | Blog categories |
| `nav` | Navigation links |

After changing the config or any file in `src/` or `public/`, run `npm run build` again.

## 3. How the speed test works

All measurement code is in `public/assets/js/speedtest-engine.js` (about 480 lines, readable).

* **Ping**: one warm-up request (DNS and TLS, discarded), then N tiny HTTPS requests, timed with the Resource Timing API where the server allows it. Ping is the median; jitter is the mean absolute difference between consecutive pings; failed requests count as loss. This is HTTP latency, not ICMP, and the pages say so.
* **Download**: parallel streams read real bytes from the server for about 10 seconds. The first 1.5 s (TCP slow start) is excluded; speed is bytes received after that point divided by the time.
* **Upload**: browsers report upload progress when data enters socket buffers, not when the server has it, which distorts results. So the engine only counts requests that **completed**, spreads each request's bytes over its own duration, and sizes requests adaptively (about 0.8 s each). In-flight requests are allowed to finish after the time is up so every byte in the window is accounted for.
* Errors (offline, blocked, server error) show a clear message and never a number. Stop and Restart both work mid-test.

### Verified accuracy

The engine was run in headless Chrome against a local LibreSpeed-protocol server (`tools/dev-speed-server.js`) whose real data transfer was rate-limited to a known speed. Measured result against the configured limit:

| Limit | Download measured | Upload measured |
|---|---|---|
| 5 Mbps | 4.87 | 5.12 |
| 20 Mbps | 19.5 | 20.0 |
| 100 Mbps | 97.2 | 100 |
| 400 Mbps | 388 | 401 |

Download reads about 3 percent low because only payload bytes are counted (HTTP and TCP framing are not).

## 4. Speed test server

The engine supports two backend types. Both are configured under `speedTest.servers` in `site.config.json`. If you list several, visitors get an "Automatic (lowest latency)" option plus a picker.

### A. Cloudflare (default, zero setup)

```json
{ "id": "cloudflare", "name": "Cloudflare Global Network (nearest edge)", "type": "cloudflare", "url": "https://speed.cloudflare.com" }
```

Cloudflare documents these measurement endpoints (`/__down?bytes=N`, `/__up`) and states they accept cross-origin requests from any origin; the nearest data center answers each request. Things to know:

* I could not reach `speed.cloudflare.com` from the build environment, so **this backend has not been exercised live by me**. The engine's protocol handling is tested against the LibreSpeed-protocol server above, and the Cloudflare adapter follows Cloudflare's documentation. After deploying, run one test and confirm that you get real numbers (checklist in section 6).
* The best-effort extras (`/meta` for server city and ISP name) are not part of Cloudflare's documented measurement endpoints. If they stop working, the test still runs and the IP card falls back to ipwho.is.
* Cloudflare gives no published guarantee for high-volume commercial use of this service. Read their terms, and for a busy production site use option B.

### B. Self-hosted LibreSpeed backend (recommended for production)

You control capacity, location and terms. You need a VPS with a good, unmetered or high-allowance network port, Docker, and a domain name.

```bash
cd server
cp .env.example .env          # set SPEED_DOMAIN=speed.yourdomain.com
docker compose up -d          # LibreSpeed (backend mode) + Caddy with automatic HTTPS
curl -i https://speed.yourdomain.com/empty.php
```

The last command must return `HTTP 200` and an `access-control-allow-origin: *` header. Then add it to the config:

```json
"servers": [
  { "id": "eu", "name": "Frankfurt, Germany", "type": "librespeed", "url": "https://speed.yourdomain.com" }
]
```

Run `npm run build` and redeploy. The build adds the server's origin to the Content-Security-Policy automatically.

Server requirements and tips:

* **HTTPS is mandatory.** An HTTPS website cannot call an HTTP backend (mixed content).
* **No compression and no buffering** on the test paths. The provided Caddyfile and the nginx example in `deploy/` already do this.
* Allow request bodies of at least 8 MB (the engine uploads up to 7 MB per request).
* The server's network port is your test ceiling. A 1 Gbps port cannot measure more than 1 Gbps, and several visitors share it.
* For international visitors, run one backend per region and list them all; the engine picks the lowest-latency one.
* The Docker image is `ghcr.io/librespeed/speedtest` with `MODE=backend` (test endpoints only; it listens on port 8080 inside the container). Official documentation: the LibreSpeed repository's `doc_docker.md`.

### C. Local development backend

`npm run dev:backend` starts `tools/dev-speed-server.js`, which implements the LibreSpeed endpoints in Node. Data really crosses the socket, so over localhost you will see multi-gigabit speeds. `--rate 100` throttles the real transfer to 100 Mbps so you can check accuracy. To test the site against it, create `site.config.local.json`:

```json
{ "speedTest": { "servers": [ { "id": "local", "name": "Local dev backend", "type": "librespeed", "url": "http://localhost:8787" } ] } }
```

Never use it in production.

## 5. Hosting

Build first (`npm run build`), then publish the `dist/` folder. Set `siteUrl` (or the `SITE_URL` variable) to the final domain before the production build.

| Host | How |
|---|---|
| **Cloudflare Pages** | Connect the repository. Build command `npm run build`, output directory `dist`. `dist/_headers` is applied automatically |
| **Netlify** | Connect the repository (`netlify.toml` is included) or drag `dist/` into the dashboard. `_headers` is applied automatically |
| **Vercel** | Import the repository (`vercel.json` is included). It sets common security headers; add the CSP from `dist/_headers` as a header if you want it |
| **Your own VPS (nginx)** | Copy `dist/` to `/var/www/netspeedcheck` and adapt `deploy/nginx-site.conf.example`. Use certbot for HTTPS |
| **Apache / shared hosting** | Upload the contents of `dist/` to the web root and copy `deploy/apache.htaccess` to `.htaccess` |
| **GitHub Pages** | Works for the pages, but it cannot set custom headers, so the CSP and caching headers will not apply |

Only the generated files are needed on the server. The site works from any path because all assets use root-relative URLs, so host it on a domain or subdomain root, not in a sub-folder.

Do these once after going live:

1. Add the site to Google Search Console and Bing Webmaster Tools and submit `https://yourdomain/sitemap.xml`.
2. Check a page with the Rich Results Test (FAQ and Article markup) and share a link to see the Open Graph card.
3. Make HTTPS redirects and a single canonical host (with or without `www`) work.

## 6. Post-deployment checklist

- [ ] Open `/speed-test/`, press Start Test, and confirm download, upload, ping and jitter all fill in with plausible numbers.
- [ ] Press Stop mid-test (should say "Test stopped"), then run again.
- [ ] Turn Wi-Fi off and press Start (should show the offline message, not a number).
- [ ] The IP card shows your IP and ISP (it may show "Lookup failed" if an ad blocker blocks the lookups; that is handled gracefully).
- [ ] Contact form: with no `contactFormEndpoint`, it opens an email draft. With one, you receive the message.
- [ ] Open DevTools, Console: no Content-Security-Policy violations.
- [ ] `view-source:` a page: title, description, canonical and JSON-LD match that page.

## 7. Advertising

`ads.mode` in `site.config.json`:

* `placeholder` (default): labeled dashed boxes so you can review the layout.
* `off`: no ad slots at all.
* `custom` (**currently active**): an ad-network banner snippet. It is configured under `ads.custom.units` in `site.config.json`. Each unit has the network's `key`, the `scriptSrc` of its invoke script, its `width` and `height`, the `slots` it fills (`header`, `footer`, ...) and an optional `minWidth` / `maxWidth` (screen width in pixels). The current unit is a 728x90 banner for header and footer on screens 768 px wide or more. On smaller screens it is hidden, because a 728 px banner does not fit a phone and scaling it down is not allowed by most networks. To earn on phones, create a 320x50 (or 300x250) placement in your ad network, then add a second unit with its own key, `"width": 320, "height": 50, "maxWidth": 767` and the same slots. The banner runs inside a sandboxed iframe so the ad script cannot touch the site; if your network needs more access, set `"sandbox": false` in `ads.custom`.
* `adsense`: fill in `adsenseClient` (your public `ca-pub-...` ID) and one slot ID each under `slots`. A slot without an ID is simply not rendered. Also create `public/ads.txt` with the line Google gives you.

How ads are kept away from the test:

* Slots have fixed reserved heights, so nothing moves while a test runs. This site never refreshes ads; what the ad network's own script does inside its iframe is outside our control, so watch for aggressive ad formats from any network.
* The AdSense script loads only after the page has finished loading and the browser is idle, and **if a test is running it waits until the test ends** (`public/assets/js/ads.js`). Ads are never refreshed.
* The sidebar ad exists only where there is a sidebar (wide screens). The test card itself never has an ad inside or touching it.

Which pages show ads is set per page: `"noAds": true` in a page's `{{meta}}` block removes all slots (used on About, Contact, Privacy, Terms and 404), and `"adSlots": ["footer"]` keeps only the listed slots (used on Home).

Before enabling ads, note: AdSense needs a consent solution for visitors in the EEA, UK and Switzerland (a Google-certified CMP). That is not included. The strict CSP is not emitted in `adsense` or `custom` mode, because ad networks load third-party scripts; add your own CSP once you know which hosts your ad setup needs.

## 8. Adding blog articles

1. Copy `src/blog/_template.html` to `src/blog/your-slug.html` and edit the `{{meta}}` block (slug, title, description, category, date).
2. Write the body (see the comments in the template: `id` on every `<h2>`, no `<h1>`, no inline `style=""`).
3. `npm run build`. The article page, category listing, related posts, breadcrumbs, Article schema, sitemap entry and a table of contents are generated. One in-content ad is placed before the third heading.

Pages live in `src/pages/`. Tokens available in content: `{{widget:speedtest}}`, `{{widget:ping}}`, `{{widget:tools}}`, `{{widget:history}}`, `{{widget:contact}}`, `{{ad:content}}`, `{{faq}}`, `{{blog:latest}}`, `{{site.name}}`, `{{site.url}}`, `{{site.email}}`.

## 9. What works and what does not

| Feature | Status |
|---|---|
| Download, upload, ping, jitter, loss (ping page) | Real measurements |
| Public IP and ISP | Real lookup through Cloudflare, falling back to ipwho.is. ISP names come from IP databases and can be wrong or generic |
| Internet connection status | Online/offline from the browser, plus a "Check now" button that sends a real request |
| WiFi information | **Websites cannot read your Wi-Fi name, signal, channel or password.** The site shows only what Chromium browsers expose through the Network Information API (connection type, effective type, rough downlink and RTT) and says "Not provided by this browser" elsewhere |
| Browser limits | A browser test measures the path to one server, uses HTTP/2 or HTTP/3 multiplexing, and can read lower than native apps on multi-gigabit lines |
| Data saver | If the browser reports Data Saver, the test asks before starting |

## 10. Legal pages

The Privacy Policy and Terms are **templates written to match what this code actually does** (third-party speed server, IP lookup services, local-storage history, contact form, ads). They are not legal advice. Have a qualified person review them for your country and business, and update them if you add analytics, a consent banner, an ad network or another backend.

## 11. Project structure

```
netspeedcheck/
├── site.config.json            all site settings
├── package.json                npm scripts (no dependencies)
├── netlify.toml  vercel.json   host configuration
├── .github/workflows/pages.yml  GitHub Pages deploy
├── LICENSE  .gitignore  .gitattributes
├── src/
│   ├── pages/                  Home, Speed Test, Ping, WiFi guide, About, Contact, Privacy, Terms
│   └── blog/                   5 articles + _template.html
├── public/                     copied into dist/ as-is
│   └── assets/
│       ├── css/style.css       design system, dark/light themes, responsive layout, ad slots
│       ├── js/
│       │   ├── speedtest-engine.js   measurement engine (download/upload/ping/jitter)
│       │   ├── speedtest-ui.js       gauge, buttons, results, history
│       │   ├── ping-ui.js            ping test page
│       │   ├── connection.js         IP, ISP, status, network info
│       │   ├── contact.js  ads.js  app.js  theme-init.js
│       └── img/                logo, favicon, Open Graph image
├── tools/
│   ├── build.js                static site generator, sitemap, robots, headers, link check
│   ├── serve.js                local preview server
│   ├── dev-speed-server.js     local LibreSpeed-protocol test backend (development only)
│   └── og-source.svg           source of the Open Graph image
├── server/                     self-hosted LibreSpeed + Caddy (docker-compose.yml, Caddyfile)
├── deploy/                     nginx and Apache examples
└── dist/                       generated output (deploy this)
```

No secrets are stored anywhere in this project. `dist/assets/js/config.js` contains only public settings (the AdSense publisher ID and form endpoint are public by design).

## 12. Uploading to GitHub

Everything is inside this one folder. Upload the **contents of the folder** (not a zip file) so that `package.json` sits at the top level of the repository.

* **With git:** `git init && git add -A && git commit -m "NetSpeedCheck" && git branch -M main && git remote add origin <your-repo-url> && git push -u origin main`
* **Without git (browser):** create a repository, click "Add file > Upload files", and drag in everything from inside the `netspeedcheck` folder (about 45 files, under GitHub's 100-files-per-upload limit). Hidden items such as `.github`, `.gitignore` and `.gitattributes` must be included; if your file manager hides them, enable "show hidden files".
* `dist/` is deliberately **not** uploaded (it is generated). Netlify, Cloudflare Pages, Vercel and the included GitHub Actions workflow (`.github/workflows/pages.yml`) all run `npm run build` for you.
* **GitHub Pages:** enable Settings > Pages > Source "GitHub Actions". Project sites are served from `/repo-name/`, which breaks the site's root-relative links, so use a custom domain or name the repository `username.github.io`. Set a repository variable `SITE_URL` to the final address.
* Never commit `site.config.local.json` (it is git-ignored).

* **No folder upload available?** Run `npm run flat` to create `flat/`, a copy with all files in a single folder (`src/pages/index.html` becomes `src__pages__index.html`). Select all files in it and upload them together; `npm run build` rebuilds the folder tree automatically.
