#!/usr/bin/env node
/**
 * Creates flat/ : every project file in ONE folder (no sub-folders), for upload tools that cannot upload folders
 * (e.g. the GitHub web page on a phone). "/" in a path becomes "__":  src/pages/index.html -> src__pages__index.html
 * tools__build.js rebuilds the real folder tree automatically, so `npm run build` works the same.
 *
 *   npm run flat
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
if (fs.existsSync(path.join(__dirname, 'tools__serve.js'))) { console.error('Run this from the normal (folder) layout.'); process.exit(1); }
const OUT = path.join(ROOT, 'flat');
const SKIP = new Set(['.git', '.github', 'dist', 'node_modules', 'flat', '.flat-work', '.gitignore', '.gitattributes', 'site.config.local.json', '.DS_Store']);

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (SKIP.has(e.name)) return [];
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [path.relative(ROOT, p).split(path.sep).join('/')];
  });
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT);
const files = walk(ROOT);
for (const rel of files) {
  if (path.basename(rel).includes('__')) throw new Error(`"${rel}" already contains "__"; rename it first`);
  const name = rel.split('/').join('__');
  const src = path.join(ROOT, rel);
  const dest = path.join(OUT, name);
  if (rel === 'package.json') {
    fs.writeFileSync(dest, fs.readFileSync(src, 'utf8').replace(/tools\//g, 'tools__'));
  } else if (rel === 'README.md') {
    const note = `> **Flat layout.** This copy has every file in one folder so it can be uploaded without folder support. In file names, \`__\` stands for a folder separator (\`src__pages__index.html\` is \`src/pages/index.html\`). \`npm run build\` rebuilds the real tree in a temporary \`.flat-work/\` folder and writes the site to \`dist/\`, so everything below works unchanged, except that paths such as \`src/blog/\` are files named \`src__blog__*.html\`. To use GitHub Actions, create the file \`.github/workflows/pages.yml\` on GitHub (Add file > Create new file) and paste the contents of \`github-pages-workflow.yml\`.\n\n`;
    fs.writeFileSync(dest, note + fs.readFileSync(src, 'utf8'));
  } else {
    fs.copyFileSync(src, dest);
  }
}
fs.copyFileSync(path.join(ROOT, '.github/workflows/pages.yml'), path.join(OUT, 'github-pages-workflow.yml'));
console.log(`[flat] ${fs.readdirSync(OUT).length} files in one folder -> flat/`);
