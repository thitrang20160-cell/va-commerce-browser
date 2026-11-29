# v1.2.0 · WP-120.1 local acceptance

Scope: lightweight monitoring only. No new MCP tool, paid API, external write, credential grant or production rollout. Standard OSS surface remains exactly 29 tools.

## Contract

`src/asin-monitor.js` reuses discovery identities and multilingual challenge checks across nine marketplaces. The owned desktop IPC exposes a separate, sandboxed, self-only CSP window. All page text is untrusted, sanitized and rendered with textContent. Nothing navigates, solves challenges or submits forms in the inspected document.

Only bounded structured metrics persist to `asin-monitor.json` via exclusive temporary file, atomic rename and mode 0600 (Windows inherits filesystem ACL semantics). Maximum 30 identities, 180 snapshots each, 200 alerts total; three latest low-star excerpts, 140 characters each. Snapshot history keeps fingerprints rather than review bodies. No raw HTML or screenshots are stored. Export files are explicitly user-requested and separate from the bounded store; delete exported copies when no longer needed. Exports reject a symlink/junction and neutralize spreadsheet formula prefixes.

Default interval 24 hours, ±15% jitter with a hard 60-minute floor. Manual checks, failed attempts and restarts obey the same floor. Multiple products run serially, with 5–15 second gaps. Automatic checks defer during pause, update installation, batch/SOP work, uncertain receipts and dependency installation. Each background tab is inactive, owned, isolated-world read-only, bounded by a 30-second deadline, and closed after reading or shutdown. An active foreground tab is required.

Verification or sign-in stops the whole sweep immediately, marks attention, preserves the prior baseline and suspends automatic retries for that product. Open its page and complete authentication manually; retry after the minimum interval. Other valid products may resume at their scheduled intervals. No challenge bypass exists.

Five alert types: increased offers, same-currency price change, nonempty BuyBox seller change, BSR swing, unseen low-star fingerprints / increased negative count. Missing metrics remain unknown; no currency conversion, inferred missing values or full-market claim. Identical signatures deduplicate within the configured cooldown (60 minutes to 7 days) using a separate bounded index (900 entries per item); alert rollover does not reset cooldown, including after restart. Notifications can be muted; automated/headless checks never show system notifications. Session page watches only receive monitor events for the exact matching product URL, using their existing cursor contract.

## Interface and regression evidence

Both desktop editions provide a permanent browser-toolbar entry and unread badge without adding sidebar height, plus a boutique-card add action. The independent monitor window provides watchlist, native-currency SVG trends, alerts/read status, thresholds, interval, notifications, exports, clear/remove, product opening and boutique handoff. IPC is restricted to the owned main frame and `MONITOR_COMMANDS`; external pages and other modals cannot use it. An in-flight monitor also blocks update restart.

Final command outcomes, counts, source diff, hashes, screenshots and visual review are recorded in `evidence/milestone-6-monitor-20261129/RESULT.md` in the implementation workspace. M1–M6a are regressed in both editions in addition to the new unit and Electron tests. Screenshot fixtures cover Chinese/English and light/dark, 680/900/1180 px monitor windows and 300/400/590 px sidebars. Site and default sessions intercept all HTTPS fixture requests; no real marketplace or chargeable API is contacted.

## Practical limits

Monitoring runs only while the desktop app is open. Only the product page's currently visible signals can be read; missing or virtualized offers, BuyBox, BSR or reviews remain unknown. Live regional markup/access can drift and was not validated by fixture tests. The bounded 180-point history is rolling, not an annual raw-data archive. Exports and user-requested QA screenshots are not part of monitor storage. Optional desktop notifications still depend on OS permissions and notification settings.

OSS changes are committed locally for independent review only; no push or tag is authorized in this step.

## Local gate outcomes (2026-11-29)

- Syntax: 138 JavaScript/CJS/MJS files; main units 216/216, permissions 7/7, OSS-mode smoke exactly 29 tools.
- OSS units: 195/195; desktop smoke 1/1; release configuration checks passed in both workspaces. Export allowlist: 127 byte-identical source files, 129 output files; private/Pro/sensitive hits: zero.
- M1–M6b Electron regressions passed in both editions. The new monitor matrix has 32 screenshots (entry, native-currency trends, attention and settings × Chinese/English × light/dark × two editions), zero renderer/CSP errors. M3's four actual A4 PDFs contain eight rendered pages. M1's focus reduction remains 61.4%–61.7%.
- The storage stress case uses 30 products × 180 snapshots, 900 cooldown entries per product and 200 alerts, including maximum-length multibyte text, and asserts a store smaller than 5 MiB. Exports and QA images remain outside this storage budget. Separate tests verify deduplication after alert rollover/restart and expiry of the bounded cooldown index.
- Visual review caught the initial entry inside the discovery-only mode bar. It was moved to permanent browser chrome; a native mouse-input test now proves the visible entry opens the window in ordinary browsing, and screenshots verify its unread red dot/count. Affected unit, M1 and M6b checks were rerun in both editions after this correction.
- One isolated post-visual OSS run returned `read_unavailable` for the Temu fixture. Failure screenshot/logs were retained. Diagnostic reruns did not reproduce it; no timeout or assertion was relaxed. Read failures now retain a bounded, whitelisted error code rather than any raw exception/message. This transient remains a review note, not proof of live platform behavior.
