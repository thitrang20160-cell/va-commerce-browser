# v1.2.1 · Export actions and expanded previews

Scope: eight managed export/download surfaces and four independent preview modes. No external MCP tool, production write, paid API or deployment is introduced.

Managed actions validate an existing ordinary absolute file, reject traversal, control characters, symlinks/junctions and escapes from trusted roots. Direct open has a strict document/data extension allowlist. Folder copy/open is separately bound to a known local model package (including superseded packages); interactive preview requires the current draft. Completed local exports are recorded in Downloads with bounded history while preserving active download records.

Independent preview supports the existing offline STL viewer, sanitized local CAD SVG as an inert image, strictly validated HTTPS product-CDN images and offline monitor SVG/history. IPC is restricted to owned main frames. A preview can read/render only its bound model or export only its bound monitor; deleted/stale sources become unavailable. No raw page HTML is rendered. Chinese/English and light/dark reuse the established design tokens.

Image/blueprint zoom uses native pixels: **100%** is actual size, while **Fit** displays the entire image and adapts to resizing. Manual zoom is bounded to 50%–400%; automatic Fit can go below 50% for very large assets. Tests distinguish Fit from native size at the minimum window size and verify drag-to-pan after zooming.

See `evidence/v1.2.1-export-preview-20261129/RESULT.md` in the implementation workspace for final gate counts, screenshots, repair notes and local OSS commit. OS open/reveal effects are injected during Electron tests; clipboard copies use the real isolated test interaction. All Electron runs use independent user/data directories and disable GPU; daily profiles/processes are untouched. OSS remains exactly 29 tools and is committed only locally pending review.

Local gate results (2026-11-29): main **234/234**, permissions **7/7**, OSS **213/213**, desktop smoke **1/1**, exact standard MCP **29**. M1–M6b regressions and v1.2.1 real Electron UI checks pass in both editions, Chinese/English and light/dark. The new UI suite produces **96 screenshots** across eight export/download surfaces and four preview modes; it verifies native drag, zoom/pan, Esc close, real clipboard copies, current-draft invalidation, IPC refusal and 300/400/590px CAD toolbars. M1 focus reduction remains **61.44%-61.75%**. No paid API, dependency install, live marketplace compatibility claim or production update is part of this acceptance.

Verification commands: `npm run test:unit`, `npm run test:permissions`, `node tests/oss-electron-smoke.js`, `node tests/v121-ux-electron.cjs`, OSS export/leak audit, and OSS `npm test`, `npm run check:release`, `npm run test:desktop`. The same Electron suite is run with `--mode oss` from the exported repository. All release/asset paths are local; a local commit is prepared for review without pushing or tagging.
