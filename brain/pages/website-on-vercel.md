---
id: website-on-vercel
title: "The public website runs on Vercel (static public/ + Node Function)"
category: decision
status: active
tags: [website, vercel, mangafire, anilist, manga]
created: "2026-12-29T02:53:29"
updated: "2026-12-29T02:53:30"
---

<!-- compiled_truth -->
<current best understanding — replace this with the real content>

## Timeline

- time: 2026-12-29T02:53:29
  kind: decision
  summary: "Created this page: The public website runs on Vercel (static public/ + Node Function)"
  source: "site/vercel.json, site/api/[...path].js, site/README.md, Vercel deployment dpl_AZpaej654CR1hDYgJNdXZC9NtVSu, 2026-12-29"
  affects: [website-on-vercel]

- time: 2026-12-29T02:53:29
  kind: decision
  summary: "Website host moved to Vercel: static site/public plus api/[...path].js Node Function over worker.js with an /api/:path* rewrite; project sekai-web, production https://sekai-web.vercel.app, auto-deploy on push to main; old Freebuff Sites deployment unpublished and its manifest/site id removed"
  source: "site/vercel.json, site/api/[...path].js, site/package.json, Vercel project prj_exKPD4c8II0yqFArfHtdXFDyHSqI"
  affects: [website-on-vercel, website-on-cloudflare-worker, website-manga-sources]

- time: 2026-12-29T02:53:30
  kind: evidence
  summary: "Vercel production verified 2026-12-29: curl static and API routes 200 (nested routes after the /api/:path* rewrite), headless Edge 8/8 (landing, /home, 120 MangaFire chapters, embedded reader, /search, no page errors), server canary 9/10 (only mangafire signer upstream key_retired); mfcdn page proxy still 403 (502); old Sites URLs 404 after unpublish"
  source: "curl, headless Edge CDP, SEKAI_SITE_ORIGIN=https://sekai-web.vercel.app node server/scripts/canary.mjs, sites inspect, 2026-12-29"
  affects: [website-on-vercel, website-manga-sources]
