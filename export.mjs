#!/usr/bin/env node
/**
 * export.mjs — export resume.html → resume.pdf via decktape
 * Usage: node export.mjs
 */

import { readFileSync, writeFileSync, unlinkSync } from 'fs';
import { execSync } from 'child_process';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SLIDES_FILE = resolve(__dirname, '_slides.html');
const OUT_FILE    = resolve(__dirname, 'resume.pdf');
// Chrome UA so Google Fonts returns woff2 (not woff)
const FONT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// ── 1. Download & inline Google Fonts ────────────────────────────────────────
console.log('Downloading fonts…');

const src = readFileSync(resolve(__dirname, 'resume.html'), 'utf8');

// Grab the Google Fonts URL from resume.html
const fontLinkMatch = src.match(/href="(https:\/\/fonts\.googleapis\.com\/css2[^"]+)"/);
if (!fontLinkMatch) { console.warn('No Google Fonts link found, skipping font embed.'); }

let embeddedFontStyle = '';
if (fontLinkMatch) {
  try {
    const fontCssUrl = fontLinkMatch[1];
    const fontCssRes = await fetch(fontCssUrl, { headers: { 'User-Agent': FONT_UA } });
    let fontCss = await fontCssRes.text();

    // Download each referenced font file and replace with data URI
    const fontUrls = [...fontCss.matchAll(/url\((https:\/\/[^)]+)\)/g)].map(m => m[1]);
    await Promise.all(fontUrls.map(async url => {
      const res  = await fetch(url);
      const buf  = await res.arrayBuffer();
      const b64  = Buffer.from(buf).toString('base64');
      const mime = url.includes('.woff2') ? 'font/woff2' : 'font/woff';
      fontCss = fontCss.replaceAll(url, `data:${mime};base64,${b64}`);
    }));

    embeddedFontStyle = `<style>\n${fontCss}\n</style>`;
    console.log(`Embedded ${fontUrls.length} font files`);
  } catch (e) {
    console.warn('Font download failed, falling back to system fonts:', e.message);
  }
}

// ── 2. Build slides wrapper from resume.html ──────────────────────────────────
// Extract <head> contents, stripping external font links (we embed instead)
const rawHead = src.match(/<head>([\s\S]*?)<\/head>/i)?.[1] ?? '';
const headContent = rawHead
  .replace(/<link[^>]*fonts\.googleapis\.com[^>]*>/g, '')
  .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>/g, '')
  .trim();

// Extract each top-level <div class="cv..."> block via balanced-tag parsing
const cvBlocks = [];
const tagRe = /<div\s+class="cv[^"]*">/g;
let m;
while ((m = tagRe.exec(src)) !== null) {
  let depth = 1, i = m.index + m[0].length;
  while (i < src.length && depth > 0) {
    if (src[i] === '<') {
      if (src.startsWith('<div', i))   depth++;
      if (src.startsWith('</div>', i)) { depth--; if (depth === 0) break; }
    }
    i++;
  }
  cvBlocks.push({ outer: src.slice(m.index, i + 6), openTag: m[0] });
}

if (cvBlocks.length === 0) { console.error('No .cv pages found in resume.html'); process.exit(1); }

const slidesHtml = `<!DOCTYPE html>
<html lang="en">
<head>
${headContent}
${embeddedFontStyle}
</head>
<body>
<style>
  body { background:#18222f; padding:0; gap:0; min-height:unset; overflow:hidden; }
  .cv { display:none !important; }
  .cv.active { display:flex !important; }
</style>

${cvBlocks.map((b, i) =>
  b.outer.replace(b.openTag, b.openTag.replace('class="', `id="slide-${i}" class="`))
).join('\n\n')}

<script>
  const slides = Array.from(document.querySelectorAll('.cv'));
  let current = 0;
  function show(n) {
    slides.forEach((s, i) => s.classList.toggle('active', i === n));
    current = n;
  }
  document.addEventListener('keydown', e => {
    if (e.key === 'ArrowRight' || e.key === ' ') show(Math.min(current + 1, slides.length - 1));
    if (e.key === 'ArrowLeft') show(Math.max(current - 1, 0));
  });
  show(0);
  window.DeckTapeGeneric = {
    isActive:      () => true,
    slidesCount:   () => slides.length,
    currentSlide:  () => current + 1,
    currentSlideId:() => slides[current].id,
    nextSlide:     () => { if (current < slides.length - 1) { show(current + 1); return true; } return false; },
    previousSlide: () => { if (current > 0) { show(current - 1); return true; } return false; },
  };
<\/script>
</body>
</html>`;

writeFileSync(SLIDES_FILE, slidesHtml);
console.log(`Built slides wrapper (${cvBlocks.length} pages)`);

// ── 3. Run decktape via file:// (no HTTP server needed) ──────────────────────
const fileUrl = 'file:///' + SLIDES_FILE.replace(/\\/g, '/');
try {
  execSync(
    `npx decktape generic` +
    ` --size 794x1123` +
    ` --pause 800` +
    ` --load-pause 1500` +
    ` --slides 1-${cvBlocks.length}` +
    ` "${fileUrl}"` +
    ` "${OUT_FILE}"`,
    { stdio: 'inherit', cwd: __dirname }
  );
  console.log(`\n✓ Exported → ${OUT_FILE}`);
} finally {
  try { unlinkSync(SLIDES_FILE); } catch {}
}
