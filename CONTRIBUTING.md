# Contributing to VaMoon AI Browser Core · 参与共建 VaMoon 开源底座与行业套件

Thank you for your interest in contributing to **VaMoon AI Browser Core**!  
感谢你关注并参与共建 **VaMoon AI 浏览器开源通用底座**！

We adopt an **Open-Core Architecture（开放内核架构）**:
- **Open-Source Core (`VaMoon Core`, AGPL-3.0 + Commercial Dual License)**: Multi-identity isolated browser spaces, zero-disruption background tabs, `-93.5%` token compact snapshots, multi-agent tab leases, SHA-256 idempotent action ledger, local video reading, encrypted local mailbox, web monitor, Command Deck, and the **`ModuleHost` + `vamoon.pack.v1` Suite SDK**.
- **Vertical Suites (Layer 2 Packs)**: Official first-party commercial suites (such as **VaMoon Commerce Suite**, distributed via [zeyuan-xinyi.com](https://zeyuan-xinyi.com)) remain closed-source, while **community & partner developers are warmly invited to build, open-source, or monetize their own vertical suites** on top of VaMoon Core!

---

## 1. Ways to Contribute · 你可以通过哪些方式参与？

### A. Build a New Vertical Suite（开发新的行业套件 — 最欢迎！）
VaMoon Core was engineered from day one so **one universal browser kernel can power any domain**:
- 📈 **Finance & Equity Research Suite**（投研/财报/行情监控与研报整理）
- ⚖️ **Legal & IP Compliance Suite**（法规检索/案卷追踪/商标专利检索工作台）
- 🎯 **Recruiting & Talent Sourcing Suite**（多渠道招聘候选人对比与简历整理）
- 📣 **Social Media & Content Ops Suite**（多账号独立环境管理/数据复盘/素材采集）
- 🛠️ **DevOps / QA / Support Suite**（多环境测试/工单分拣/后台巡检与告警）
- 📚 **Academic & Technical Research Suite**（论文检索/视频课程精读/知识卡片沉淀）

Start from our runnable template in [`examples/hello-suite/`](./examples/hello-suite/) and read [`docs/BUILD_A_SUITE.md`](./docs/BUILD_A_SUITE.md).  
When your suite is ready, open a **Suite Proposal** issue or PR to get listed in our official Community Suites showcase!

### B. Improve VaMoon Core（优化通用底座）
- Accessibility snapshot accuracy & token reduction improvements
- Additional MCP client auto-config adapters (`scripts/setup-mcp.mjs`)
- Network proxy & cloud provider adapters (`modules/ip-providers/`)
- Cross-platform packaging & polish (Windows / macOS / Linux)
- Translations & documentation improvements

---

## 2. Three-Layer Architecture Rules · 底座红线（必读）

All PRs into VaMoon Core **must** respect the frozen boundary in [`docs/VAMOON_CORE_PROTOCOL_V1.md`](./docs/VAMOON_CORE_PROTOCOL_V1.md):

1. **Dependencies only flow downward**: `Layer 2 (Vertical Suites)` → `Layer 1 (Universal Modules)` → `Layer 0 (VaMoon Core)`.
2. **Zero vertical domain hardcoding in Core**: Core files (`tests/kernel-boundary.js`) must remain 100% domain-agnostic — no hardcoded industry websites, proprietary SaaS endpoints, or industry jargon.
3. **Never bypass anti-bot / CAPTCHA / login walls**: Always surface `HUMAN_VERIFICATION_REQUIRED` and hand control to the human user in the visible window.
4. **Least-privilege security**: External/community modules cannot claim `node_host: true` or read OS keychain secrets without explicit host verification and user consent.

---

## 3. Local Development & Testing · 本地开发与验证

```bash
# Node.js >= 22 required
npm install

# Run all core unit & contract tests (including kernel boundary & hello-suite checks)
npm test

# Launch VaMoon AI Browser Core locally
npm start
```

Before opening a Pull Request, please confirm:
- [ ] `npm test` passes with **0 failures** (including `tests/kernel-boundary.js` and `tests/hello-suite.js`).
- [ ] No hardcoded API keys, cookies, or personal tokens appear anywhere in diffs or test fixtures.
- [ ] New modules/suites include a valid `vamoon-module.json` / `vamoon-pack.json` checked by `src/module-schema.js`.

---

## 4. License Notice · 开源协议说明

By submitting a Pull Request to VaMoon AI Browser Core, you agree that your contribution is licensed under the repository's **AGPL-3.0-only + Commercial Dual License** (see [`LICENSE`](./LICENSE) and [`COMMERCIAL_LICENSE.md`](./COMMERCIAL_LICENSE.md)).  
If you build an **independent external suite / MCP service** in your own repository using our documented protocols (`vamoon.module.v1` / `vamoon.pack.v1` / MCP), you are free to choose **any open-source or commercial license** for your own suite!
