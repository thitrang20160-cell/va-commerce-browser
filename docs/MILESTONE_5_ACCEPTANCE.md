# Milestone 5 · v1.0.0

Two separate build identities and profiles, OSS allowlist staging, manual-only update installation, strict SemVer/channel/SHA-512 gates, and live business-task restart refusal. See source evidence/milestone-5-20261129/RESULT.md for measured outcomes and packaging boundaries.

Run `npm test`, `npm run check:release`, `npm run test:desktop`, and `npm run test:milestone5` in this OSS checkout. Automated tests use isolated profiles and loopback update fixtures; they never install an update or contact the public release feed. Use `VA_SKIP_UPDATER=1` or `--no-updater` for other automation.

Production Windows NSIS / macOS zip / Linux AppImage updates use electron-updater (with differential downloads, SHA-512 and platform signature checks). Background download is allowed; automatic installation on normal quit is disabled. A user must click Restart to install, and live batch/SOP/uncertain-receipt/dependency blockers reject that request. Development feed/download testing is supported through constructor injection, with HTTPS by default and opt-in loopback fixtures.

Source builds have no automatic update provider. The Pro build has no OSS feed: its deployment-specific private publisher must be configured separately. Signing and notarization require the owner's platform credentials. CI can build unsigned artifacts when those secrets are absent; unsigned builds do not establish signed release acceptance.

Local Windows acceptance: source tests 154/154, permissions 7/7, OSS tests 133/133, desktop MCP 1/1, and standard OSS tools exactly 29. M1–M5 regressions cover both builds, both languages and themes. The NSIS installer, ZIP, blockmap and latest.yml were actually generated; source resources and feed SHA-512 were verified, and both OSS/Pro executables booted with isolated profiles. System Node and bundled Node CLI bridges were exercised. Three packaged processes verified side-by-side profiles, distinct ports and default-port collision fallback, including an opposing global mode environment variable.

The packaged edition is fixed by build metadata, and its bridge explicitly carries the correct mode. Existing global mode flags cannot silently select the other edition's default profile. OSS builds go through a clean allowlist export and a rejecting beforePack hook; the private build configuration is absent from OSS.

No platform certificate, notarization, real cross-version installation or public Release upload was performed. macOS/Linux binaries must still be verified on their CI hosts. Differential download is provided by electron-updater and blockmaps; the local fixture exercised full download, hashing and restart gates, not an actual customer upgrade. Native updater cached-file/version matching and a final live busy check precede quitAndInstall.

Dependency pins: electron-builder 26.18.0, electron-updater 6.8.11, semver 7.8.6, yaml 2.9.1; minimatch is overridden to 11.0.9 to remove the build dependency advisory. Both full and production-only npm audits returned zero known vulnerabilities at acceptance.

References: [electron-updater AppUpdater API](https://www.electron.build/v26/docs/api/electron-updater.class.appupdater/), [macOS build/signing configuration](https://www.electron.build/v26/docs/mac/). Credentials and actual release deployment remain the owner's responsibility.
