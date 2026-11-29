# v0.11.0 Milestone 1 acceptance

Validated on Windows, Node 24.11.1 and Electron 45.4.1 on 2026-11-29. Scope is WP-11.1, WP-11.2 and WP-11.3 only. No subsequent milestone or live provider deployment is included.

## Behavior and regression checks

- Six clickable steps share a focused accordion; the first unfinished step is selected automatically until the user chooses a step. Expand-all preserves all controls. Returning to distribution mode restores its search controls.
- Binary and ASCII STL preview is entirely local. Native pointer drag, wheel zoom and front/top/isometric presets change the rendered pixels. A separate sandboxed renderer exports a valid 1024×768 PNG beside the draft.
- The SafeSellAI adapter reuses `website_tools`, `get_balance` and the existing design-filtered image-upload endpoint. An explicit upload confirmation and current-price budget check precede dispatch. SHA-256 receipts bind account, category, mesh and rendered image; unknown outcomes pause further paid rechecks. Cached completed receipts avoid duplicate uploads.
- Clear, high-similarity and unscanned outcomes are tested. Patent identifiers and similarity percentages are visible; unscanned outcomes stay gray. Reports persist to the model, factory RFQ and project brief. Model/image changes invalidate prior results; late responses cannot certify replacement geometry.
- English/Chinese, light/dark and 300/400/500/590 px sidebar widths were exercised in actual Electron windows. No new panel overlays the left native browser view. No renderer/CSP errors were observed.

## Reproduction

```sh
npm test
npm run test:desktop
npm run test:milestone1
```

The exported unit/contract suite contains 33 passing tests. The desktop MCP smoke test passes with exactly 29 tools and preserves the active tab while reading background tabs. Each desktop run uses `--disable-gpu` and an isolated temporary `--user-data-dir`; it never uses a daily browser profile.

The full internal source additionally passed its syntax, unit, permission and OSS isolation gates. Detailed local logs, screenshots, metrics and hashes are retained with the internal acceptance record. Focused CAD-card height was reduced by at least 57.6% relative to expand-all in the tested completed-draft fixture; this is a reproducible scenario measurement, not a claim for every possible report size.

## OCCT sample provenance

Optional, publicly supplied acceptance inputs came from Open CASCADE's official repository at commit `4dbfdcc448c0b3e565488afcd626c84483172db9`:

| Input | Triangles | SHA-256 |
| --- | ---: | --- |
| [ASCII shape.stl](https://raw.githubusercontent.com/Open-Cascade-SAS/OCCT/4dbfdcc448c0b3e565488afcd626c84483172db9/data/stl/shape.stl) | 494 | `41793c78563624205829ef9877cc9d9f12ce9cf87ab229a786731600465734b6` |
| [Binary TR12J_OCC.stl](https://raw.githubusercontent.com/Open-Cascade-SAS/OCCT/4dbfdcc448c0b3e565488afcd626c84483172db9/data/stl/TR12J_OCC.stl) | 26,966 | `c7204731e8202f9f8f19192f95699429d7912e4dfc6a44802ebe30693c1895b7` |

These external fixtures are not bundled or relicensed in this MIT distribution. To include them in the desktop run, place them in an explicit evidence directory as `occt-shape.stl` and `occt-binary.stl`, then pass `--evidence <directory>`. The harness verifies their pinned hashes. This tests real OCCT mesh compatibility, not a new local CadQuery installation or compiler invocation.

## Limits of this acceptance

- All SafeSellAI scans use an isolated MCP contract fixture. No real credentials, paid scans, live-provider availability claim or legal clearance is involved.
- The software Canvas renderer retains full mesh geometry; larger meshes are slower than small parameterized drafts. The 26,966-triangle OCCT sample rendered in tens of milliseconds per measured frame with GPU disabled. Individual timing samples are retained in the metrics JSON.
- No public release, tag or push is part of this acceptance. External services still require the user's own authorized account and available balance.
