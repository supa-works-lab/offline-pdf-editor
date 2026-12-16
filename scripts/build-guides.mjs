// Builds the website guides from content/guides/*.md into docs/guides/,
// plus the hub page, docs/sitemap.xml and docs/robots.txt.
//   node scripts/build-guides.mjs
// Each .md starts with a JSON front matter block between lines of ---.
// Guides with "draft": true (wave 3, tools not shipped yet) are skipped.
// Body syntax: normal Markdown, plus
//   ![alt text](shot-name)   -> screenshot from docs/guides/img/shot-name.webp
//   {{cta}}                  -> install box
//   > Note text              -> highlighted note
//   ## Frequently asked questions, then ### Question / answer  -> FAQ (also as FAQPage data)
import fs from 'node:fs';
import path from 'node:path';
import { Marked } from 'marked';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SRC = path.join(root, 'content/guides');
const OUT = path.join(root, 'docs/guides');
const SITE = 'https://pdf-editor.one';
const STORE = 'https://chromewebstore.google.com/detail/offline-pdf-editor/ifoemnoigkcnnlfmkcfkckmjgaokehho';
const storeUrl = (content) => `${STORE}?utm_source=pdf-editor.one&utm_medium=guide&utm_content=${content}`;

const CATEGORIES = [
  ['start', 'Start here'],
  ['edit', 'Edit, sign and fill'],
  ['pages', 'Organise pages'],
  ['convert', 'Convert'],
  ['protect', 'Protect and privacy'],
  ['optimise', 'Optimise'],
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmtDate = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

function parse(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) throw new Error(`${file}: missing front matter`);
  const meta = JSON.parse(m[1]);
  for (const k of ['slug', 'title', 'description', 'h1', 'summary', 'category', 'keyword', 'updated']) if (!meta[k]) throw new Error(`${file}: missing ${k}`);
  if (meta.title.length > 60) console.warn(`! ${meta.slug}: title is ${meta.title.length} chars`);
  if (meta.description.length < 120 || meta.description.length > 160) console.warn(`! ${meta.slug}: description is ${meta.description.length} chars`);
  return { ...meta, body: m[2] };
}

const all = fs.readdirSync(SRC).filter((f) => f.endsWith('.md')).map((f) => parse(path.join(SRC, f)));
// DRAFTS=1 also builds the drafts, to preview them locally. Never commit that output.
const guides = all.filter((g) => !g.draft || process.env.DRAFTS);
const bySlug = Object.fromEntries(guides.map((g) => [g.slug, g]));

function render(g) {
  const marked = new Marked();
  const faqs = [];
  marked.use({
    renderer: {
      image({ href, text }) {
        if (!/^[a-z0-9-]+$/.test(href)) throw new Error(`${g.slug}: bad image ${href}`);
        if (!fs.existsSync(path.join(OUT, 'img', href + '.webp'))) throw new Error(`${g.slug}: missing screenshot ${href}`);
        return `<figure class="shot"><img src="/guides/img/${href}.webp" width="1280" height="800" loading="lazy" decoding="async" alt="${esc(text)}"></figure>`;
      },
      heading({ tokens, depth, text }) {
        const inner = this.parser.parseInline(tokens);
        const id = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
        return `<h${depth} id="${id}">${inner}</h${depth}>\n`;
      },
      blockquote({ tokens }) { return `<aside class="note">${this.parser.parse(tokens)}</aside>\n`; },
      link({ href, title, tokens }) {
        const inner = this.parser.parseInline(tokens);
        const ext = /^https?:/.test(href) && !href.startsWith(SITE);
        if (href.startsWith('/guides/')) { const s = href.split('/')[2]; if (!bySlug[s]) throw new Error(`${g.slug}: link to unknown or draft guide ${s}`); }
        return `<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ''}${ext ? ' rel="noopener"' : ''}>${inner}</a>`;
      },
    },
  });
  // Collect FAQ pairs for structured data.
  const faqPart = g.body.split(/^## Frequently asked questions\s*$/m)[1];
  if (faqPart) {
    const section = faqPart.split(/^## /m)[0];
    for (const q of section.split(/^### /m).slice(1)) {
      const [question, ...rest] = q.split('\n');
      const answer = rest.join(' ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
      faqs.push({ question: question.trim(), answer });
    }
  }
  const body = marked.parse(g.body).replace(/<p>\{\{cta\}\}<\/p>/g, cta(g, 'inline'));
  const words = g.body.replace(/[#>*_`![\]()-]/g, ' ').split(/\s+/).filter(Boolean).length;
  return { body, faqs, minutes: Math.max(2, Math.round(words / 220)) };
}

function cta(g, where) {
  return `<div class="g-cta"><div><b>Offline PDF Editor</b><span>Free for Chrome. Your PDFs never leave your computer, and it works with no internet connection.</span></div><a class="btn btn-primary" href="${storeUrl(g ? `${g.slug}-${where}` : where)}" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-chrome"/></svg>Add to Chrome, it's free</a></div>`;
}

const ICONS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
<g id="i-chrome" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="4"/><path d="M21.2 8H12M3.9 6.1 8.5 14M10.9 21.9 15.5 14"/></g>
<g id="i-arrow" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></g>
</defs></svg>`;

function shell({ title, description, canonical, ogImage, jsonld, body }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="#ffffff">
<link rel="icon" href="/assets/site/logo.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/assets/site/icon-128.png">
<link rel="stylesheet" href="/site.css">
<link rel="stylesheet" href="/guides/guides.css">
<link rel="canonical" href="${canonical}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Offline PDF Editor">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${ogImage}">
<meta name="twitter:card" content="summary_large_image">
${jsonld.map((j) => `<script type="application/ld+json">${JSON.stringify(j)}</script>`).join('\n')}
</head>
<body>
${ICONS}
<header class="nav">
  <div class="wrap">
    <a class="brand" href="/"><img src="/assets/site/logo.svg" alt="" width="28" height="28"><span>Offline <em>PDF</em> Editor</span></a>
    <nav class="nav-links" aria-label="Site">
      <a href="/#features">Features</a>
      <a href="/#privacy">Privacy</a>
      <a href="/guides/">Guides</a>
      <a href="/#faq">FAQ</a>
    </nav>
    <a class="btn btn-primary btn-small" href="${storeUrl('nav')}" rel="noopener">Get it free</a>
  </div>
</header>
<main>
${body}
</main>
<footer>
  <div class="wrap">
    <span>© 2026 Zorro Dev Labs LLC</span>
    <nav aria-label="Footer">
      <a href="/guides/">Guides</a>
      <a href="/privacy-policy.html">Privacy policy</a>
      <a href="mailto:support@zorrolabs.dev">Support</a>
    </nav>
  </div>
</footer>
</body>
</html>
`;
}

function guidePage(g) {
  const { body, faqs, minutes } = render(g);
  const canonical = `${SITE}/guides/${g.slug}/`;
  const related = (g.related || []).map((s) => bySlug[s]).filter(Boolean);
  const catName = Object.fromEntries(CATEGORIES)[g.category];
  const jsonld = [
    {
      '@context': 'https://schema.org', '@type': 'Article', headline: g.h1, description: g.description,
      image: g.hero ? `${SITE}/guides/img/${g.hero}.webp` : `${SITE}/assets/site/og-1200.png`,
      datePublished: g.published || g.updated, dateModified: g.updated, mainEntityOfPage: canonical,
      author: { '@type': 'Organization', name: 'Zorro Dev Labs LLC', url: SITE },
      publisher: { '@type': 'Organization', name: 'Zorro Dev Labs LLC', logo: { '@type': 'ImageObject', url: `${SITE}/assets/site/icon-128.png` } },
    },
    {
      '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` },
        { '@type': 'ListItem', position: 2, name: 'Guides', item: `${SITE}/guides/` },
        { '@type': 'ListItem', position: 3, name: g.h1, item: canonical },
      ],
    },
  ];
  if (faqs.length) jsonld.push({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faqs.map((f) => ({ '@type': 'Question', name: f.question, acceptedAnswer: { '@type': 'Answer', text: f.answer } })) });
  const html = `<article class="guide wrap">
  <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/guides/">Guides</a><span>›</span><span>${esc(catName)}</span></nav>
  <header class="g-head">
    <h1>${esc(g.h1)}</h1>
    <p class="g-lead">${new Marked().parseInline(g.summary)}</p>
    <p class="g-meta">Updated ${fmtDate(g.updated)} · ${minutes} min read · Works in Chrome on Windows, Mac, Linux and ChromeOS</p>
  </header>
  ${g.hero ? `<figure class="shot hero-shot"><img src="/guides/img/${g.hero}.webp" width="1280" height="800" alt="${esc(g.heroAlt || g.h1)}" fetchpriority="high"></figure>` : ''}
  <div class="g-body">
${body}
  </div>
  ${cta(g, 'end')}
  ${related.length ? `<section class="g-related"><h2>Related guides</h2><ul>${related.map((r) => `<li><a href="/guides/${r.slug}/"><b>${esc(r.h1)}</b><span>${esc(r.card || r.description)}</span></a></li>`).join('')}</ul></section>` : ''}
</article>`;
  return shell({ title: g.title, description: g.description, canonical, ogImage: g.hero ? `${SITE}/guides/img/${g.hero}.webp` : `${SITE}/assets/site/og-1200.png`, jsonld, body: html });
}

function hubPage() {
  const canonical = `${SITE}/guides/`;
  const sections = CATEGORIES.map(([key, name]) => {
    const list = guides.filter((g) => g.category === key).sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
    if (!list.length) return '';
    return `<section class="hub-sec"><h2>${esc(name)}</h2><ul class="hub-list">${list.map((g) => `<li><a href="/guides/${g.slug}/"><b>${esc(g.h1)}</b><span>${esc(g.card || g.description)}</span></a></li>`).join('')}</ul></section>`;
  }).join('\n');
  const body = `<div class="guide wrap hub">
  <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><span>Guides</span></nav>
  <header class="g-head">
    <h1>PDF guides: do it on your own computer</h1>
    <p class="g-lead">Step-by-step guides for editing, signing, redacting, merging, compressing and protecting PDFs for free, without uploading them to a website. Every guide uses Offline PDF Editor for Chrome, which works with no internet connection.</p>
  </header>
${sections}
  ${cta(null, 'guides-hub')}
</div>`;
  const jsonld = [
    { '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'PDF guides', url: canonical, hasPart: guides.map((g) => ({ '@type': 'Article', headline: g.h1, url: `${SITE}/guides/${g.slug}/` })) },
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` }, { '@type': 'ListItem', position: 2, name: 'Guides', item: canonical }] },
  ];
  return shell({ title: 'Free PDF Guides: Edit, Sign, Merge Without Uploading', description: 'Step-by-step guides to edit, sign, redact, merge, compress and password-protect PDFs for free, on your own computer. No upload, no account, works offline.', canonical, ogImage: `${SITE}/assets/site/og-1200.png`, jsonld, body });
}

// Write pages, removing folders of guides that no longer exist (or became drafts).
for (const d of fs.readdirSync(OUT, { withFileTypes: true })) {
  if (d.isDirectory() && d.name !== 'img' && !bySlug[d.name]) fs.rmSync(path.join(OUT, d.name), { recursive: true });
}
for (const g of guides) {
  fs.mkdirSync(path.join(OUT, g.slug), { recursive: true });
  fs.writeFileSync(path.join(OUT, g.slug, 'index.html'), guidePage(g));
}
fs.writeFileSync(path.join(OUT, 'index.html'), hubPage());

const latest = guides.map((g) => g.updated).sort().at(-1);
const urls = [[`${SITE}/`, latest], [`${SITE}/guides/`, latest], ...guides.map((g) => [`${SITE}/guides/${g.slug}/`, g.updated]), [`${SITE}/privacy-policy.html`, null]];
fs.writeFileSync(path.join(root, 'docs/sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(([u, d]) => `  <url><loc>${u}</loc>${d ? `<lastmod>${d}</lastmod>` : ''}</url>`).join('\n')}
</urlset>
`);
fs.writeFileSync(path.join(root, 'docs/robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);
console.log(`Built ${guides.length} guides (${all.length - guides.length} drafts skipped).`);
