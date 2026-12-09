## Summary · 变更说明
Describe what this PR changes and why:

## Layer Scope · 变更层级
- [ ] Layer 0: VaMoon Core (strictly domain-agnostic)
- [ ] Layer 1: Universal Built-in Module (Mailbox / Web Monitor / Command Deck / Proxy)
- [ ] Examples / Docs / Contributor SDK (`examples/`, `docs/`)

## Verification Checklist · 验收自查
- [ ] `npm test` passes cleanly (including `tests/kernel-boundary.js` and `tests/hello-suite.js`)
- [ ] Zero domain-specific hardcoding or proprietary SaaS coupling added to Core
- [ ] Zero credentials, cookies, or secrets included in code or fixtures
- [ ] Updated docs / tests where applicable
