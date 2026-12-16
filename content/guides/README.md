# Website guides

Source for the step-by-step guides on pdf-editor.one/guides/. Each `.md` file is one guide:
a JSON front matter block (title tag, meta description, H1, summary, category, related guides,
hero screenshot) and a Markdown body.

    npm run guides                 # builds docs/guides/*, docs/sitemap.xml, docs/robots.txt
    DRAFTS=1 npm run guides        # also builds drafts, for a local preview only (don't commit that)

Body extras: `![alt](shot-name)` inserts docs/guides/img/shot-name.webp, `{{cta}}` inserts the
install box, `> text` is a highlighted note, and `### Questions` under
`## Frequently asked questions` also become FAQ structured data. The build fails on links to
unknown or draft guides and on missing screenshots, and warns when a title tag is over 60
characters or a description is outside 120 to 160.

Guides with `"draft": true` cover tools that are not released yet (watermark, page numbers,
header & footer, flatten, repair, crop, resize, compare). When those tools ship, remove the
draft flag, run `npm run guides`, and add links to them from related guides.

Screenshots come from the real extension:

    npm run build
    node scripts/guide-fixtures.mjs /tmp/guide-fixtures
    node scripts/guide-images.mjs /tmp/guide-fixtures [shot ...]

Marketing rule: guides never mention open source, the licence or library names.
