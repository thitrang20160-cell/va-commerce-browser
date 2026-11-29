# v0.12.0 SOP Autopilot acceptance

## Behavior
- Boutique: select SellerLens, SafeSellAI text/TRO and source-image design/TRO checks, local parameterized CAD, a 1688 sourcing task, and a per-product brief.
- Distribution: existing brand/restricted-term rules and live SellerStar duplicate checks, per-item SafeSellAI dimensions, then a safe pool. A separate exact-payload confirmation hands the batch to the existing collection worker. This queues collection, not successful publication; inspect the worker receipts before claiming delivery.
- Default score floor65, design similarity threshold.78 and100 S-coin limit. NO-GO rejects before further scans. TRO/high similarity pause with evidence; reject/redesign/explicit override decisions are journaled. Unscanned never becomes green and cannot be force-cleared.
- Every external operation is claimed before dispatch. Completed responses and costs are durable before the next stage. A pending gate evaluation is itself checkpointed. Restart requires Resume; an unknown outcome blocks new effects and is never automatically resent. Cancel preserves outstanding receipts.
- Budget uses live SafeSellAI S-coin quotes and reported charges; unreported charges conservatively retain the quote. The limit cannot guarantee a remote provider honors its quote. Overcharges immediately pause. Third-party subscriptions are controlled by those accounts.
- Same inputs and provider identity reuse settled scan receipts. Changed inputs use different SHA256 keys. Distribution duplicate lookups are renewed for every run, and the account/duplicates are rechecked immediately before transfer.
- Changed similarity policies re-evaluate the saved evidence without a second paid scan. The final confirmation binds the displayed item pool and collection scope; selection/scope are locked for that decision and cleared on stop. A new discovery result does not inherit the old run's pass badge.

## Setup and boundaries
Configure the customer's own SafeSellAI MCP and SellerLens connection in Product Hub. Automatic SafeSellAI uses the existing website MCP endpoints with per-dimension receipts: text sends brand empty; image scan checks patent and TRO execution flags. Without a price/account contract it pauses, rather than silently treating service as free. Existing manual portal checks remain available.
1688 stage creates a local task using the existing Agent/Skill prompt, including product/model context. It does not silently create a paid remote sourcing task; use the existing sourcing entry to execute it. Model stage uses the existing built-in CAD generator and never installs a runtime. M1 manual OCCT and redesign-image recheck remain available.
The run journal is sop-autopilot.json in the explicitly selected application data directory. It contains only product inputs, identity hashes, decisions and receipts, not provider tokens. A corrupt journal fails closed; do not delete it to retry a possibly charged request.

## Reproducible checks
- node --test tests/sop-autopilot.js tests/sop-autopilot-providers.js tests/sop-autopilot-mcp.js
- node tests/milestone-2-electron.cjs --mode oss
- npm test and npm run test:desktop
All Electron harnesses use isolated temporary user-data-dir/data-dir, disable-gpu, and close only their own windows. The M2 harness performs three real Electron launches using the same isolated profile: pipeline/pause, restart/resume without a second text call, and safe-pool restoration without an in-memory search result. Test-only fixture parameters use environment variables because long switch combinations can terminate this Windows Electron build before JS bootstrap.

## Evidence scope
Local MCP HTTP contract fixtures exercise the actual SDK/provider adapter and UI IPC. ERP adapter integration uses a stub account/batch service; no production seller account or real paid scans are used. A gallery without authorized ERP pauses. The restored safe-pool fixture selects eligible items, requires a new explicit confirmation, and blocks transfer when its account identity differs from the current account. Stale job/gate decisions are rejected. Screenshots cover Chinese/English, light/dark, narrow widths, consent and risk/budget states. Standard OSS MCP remains29 tools. M1 regression gates also run.
