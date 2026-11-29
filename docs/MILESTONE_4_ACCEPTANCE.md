# Milestone 4 · v0.14.0

Run `npm test`, `npm run test:desktop`, and `npm run test:milestone4` in the OSS checkout. All Electron tests use independent temporary profiles. M4 exercises first launch, skip/reopen/completion, sample preservation/removal, sender restrictions, health probes and redacted diagnostics, in English/Chinese and light/dark themes. HTTP tests use tiny loopback fixture files. No paid APIs or real model installs are used. Runtime bindings execute a version/import probe only after selection and are never removed by uninstall. Diagnostics exclude endpoint names, paths, tool descriptions, raw logs and all environment values.

Validated on Windows: source unit tests 127/127, OSS 106/106, permissions 7/7, OSS desktop 1/1, and M1–M4 Electron regressions. Standard OSS MCP stays at 29 tools. Both builds share the same onboarding and connector assets.

Implementation contracts:

- `onboarding.js` detects existing application state before startup creates files. Only fresh profiles auto-open the guide. Explicit test flags/environment suppress it; Settings can reopen it. A removable fictional sample includes a local built-in draft, stays unscanned, cannot invoke paid analysis/autopilot, and never evicts real projects.
- `runtime-download.js` binds partials to their source/ETag, resumes only validated 206 responses, restarts on 200, retains interrupted partials, and preserves the destination on errors. SHA-256 is enforced when an expected digest is supplied in the spec/constructor configuration; without one only response length/minimum size is verified. No unverified checksum was invented for the upstream Whisper model.
- Disk thresholds are twice the size estimate: 360/120/190/40 MiB for CadQuery/Whisper/FFmpeg/1688. FFmpeg's Windows preflight checks its system installation volume. Unknown disk state fails closed. FreeCAD is an optional fifth binding, not an automatic install.
- Bindings are executable/import-probed and fingerprinted; changed binaries require re-binding. Uninstall only unbinds user paths. Managed deletion and diagnostics reject directory junction escapes.
- Custom slots have a 12-slot cap. Templates prefill metadata; users supply their own compatible Streamable HTTP gateway URL. No fictional official endpoints are supplied. Health probes use `tools/list` only (manual all-check and five-minute non-overlapping background check), with signatures and latency. Hub URLs require HTTPS or loopback HTTP; userinfo/query/fragment credentials are rejected and legacy unsafe URLs disabled pending reconfiguration. Use the separate local Token field.
- Diagnostics are schema-built summaries, not regex-scrubbed raw logs. They include platform/version, dependency readiness/binding flags, slot health/latency/count and receipt/error counts. They omit names, endpoints, executable paths, descriptions, log contents and all environment values.
- Electron dialog IPC validates the exact window and main frame. Dialog close replies are sent before renderer destruction to avoid a Windows native crash.

Deployment is intentionally limited to local OSS commit for review: no push, tag, updater, signing or Milestone 5 changes. Windows automation was executed; macOS/Linux were not exercised on this host.
