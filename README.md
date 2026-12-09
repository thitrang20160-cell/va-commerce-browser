# VaMoon AI Browser Core (`v1.2.1`)

[![License: AGPL-3.0 + Commercial](https://img.shields.io/badge/License-AGPL--3.0%20%2B%20Commercial-0f766e.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933.svg)](https://nodejs.org/)
[![Open Core](https://img.shields.io/badge/Architecture-Open%20Core%20%2B%20Suite%20SDK-0ea5e9.svg)](#open-core-architecture--build-your-own-vertical-suite)
[![Platforms](https://img.shields.io/badge/Platforms-Windows%20%7C%20macOS%20%7C%20Linux-0f172a.svg)](https://zeyuan-xinyi.com)
[![Token Savings](https://img.shields.io/badge/Snapshot%20Tokens--93.5%25-2dd4bf.svg)](#measured-token-efficiency-o200k_base)

**An Open-Core visible desktop AI browser kernel for multi-agent MCP workflows.**  
One real desktop browser shared safely across **Antigravity, Claude Code, Codex, Cursor, Windsurf, WorkBuddy, Cherry Studio**, and any MCP client — with **isolated identity spaces (sessions + network proxy)**, **zero-disruption background tabs**, **`-93.5%` compact semantic snapshots**, **180s per-tab agent leases**, **SHA-256 idempotent action receipts**, **local web video reading**, **encrypted local mailbox**, **web monitor**, **Command Deck**, and a **sandboxed Suite/Pack SDK (`ModuleHost` + `vamoon.pack.v1`)** so contributors can build vertical suites for any industry.

> **中文简介（VaMoon AI 浏览器 · 通用开源底座）**：采用 **Open Core（底座开源 + 官方行业套件闭源）** 模式，底座代码以 **AGPL-3.0 + 商业双协议** 开源，个人与团队自用 **100% 永久免费**。
> - **开源通用底座（本仓库）**：多身份环境隔离（独立 Cookie/独立窗口/代理守卫）、后台静默多标签不抢前台、紧凑快照直省 **93.5% Token**、多智能体租约与 SHA-256 幂等回执、一键人工接管、本机网页视频帧与字幕精读、本地加密邮箱、网页监控、Command Deck 统筹台，以及完整的 **插件与行业套件开发协议（`ModuleHost` / `vamoon.pack.v1`）**。
> - **招募全球贡献者共建行业套件**：我们开源通用底座，**诚邀开发者基于底座协议开发金融投研、法务合规、招聘寻访、社媒运营、研发运维、学术调研等各类垂直行业套件**（详见 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [docs/BUILD_A_SUITE.md](docs/BUILD_A_SUITE.md)）。
> - **官方闭源商业套件**：由万木生光 AI 自研的垂直套件（如 **VaMoon 跨境电商套件** 与云端服务）保持闭源，通过官网发行版提供：[https://zeyuan-xinyi.com/download.html](https://zeyuan-xinyi.com/download.html)。

---

## Official Brand Launch Film (`v1.2.1` · 66s · 1080p)

[![VaMoon AI Browser v1.2.1 Official Launch Film — Core Base -> Branch 01 Cross-Border Commerce -> Return to Core & Future Ecosystem](docs/va-commerce-browser-promo.gif)](https://zeyuan-xinyi.com/#launch-film)

**[▶ Watch Full 66s 1080p Launch Film with Audio](https://zeyuan-xinyi.com/#launch-film)** · **[Direct 1080p MP4](https://zeyuan-xinyi.com/assets/video/vamoon-ai-browser-v1.2.1-launch.mp4)** · **[Official Commercial Installer (Windows `v1.2.1`)](https://zeyuan-xinyi.com/download.html)**

---

## Open-Core Architecture · Build Your Own Vertical Suite

```text
┌────────────────────────────────────────────────────────────────────────────┐
│  Layer 2 · Vertical Suites (Packs)                                         │
│  ├─ Official Closed-Source Suites: VaMoon Commerce Suite (zeyuan-xinyi.com)│
│  └─ Community & Partner Suites: Finance / Legal / Recruiting / DevOps / ...│
│     Starter template -> examples/hello-suite/ (vamoon.pack.v1)             │
├────────────────────────────────────────────────────────────────────────────┤
│  Layer 1 · Universal Built-in Modules (Open Source)                        │
│  Mailbox (9 MCP tools) · Web Monitor · Command Deck · BYO & Cloud Proxies  │
├────────────────────────────────────────────────────────────────────────────┤
│  Layer 0 · VaMoon Browser Core (Open Source · Strictly Domain-Agnostic)    │
│  Isolated Identity Spaces · Visible Stage & Human Takeover · Policy Engine │
│  Background Tabs · -93.5% Snapshots · Video Reader · Receipt Ledger        │
│  ModuleHost · ContextBus (va.record.v1) · WorkflowKernel · SecretVault     │
└────────────────────────────────────────────────────────────────────────────┘
```

### Want to Build a Suite on VaMoon Core?
1. Copy [`examples/hello-suite/`](examples/hello-suite/) (already wired with `vamoon-pack.json`, `vamoon-module.json`, sandboxed `panel.html`, and declarative `workflow.js`).
2. Follow [`docs/BUILD_A_SUITE.md`](docs/BUILD_A_SUITE.md) and [`docs/VAMOON_CORE_PROTOCOL_V1.md`](docs/VAMOON_CORE_PROTOCOL_V1.md).
3. Validate with `node --test tests/hello-suite.js`.
4. Open a **[Suite Proposal](.github/ISSUE_TEMPLATE/suite-proposal.md)** to showcase your suite!

> **License Freedom for External Suites**: VaMoon Core is dual-licensed under `AGPL-3.0-only` + Commercial License. External vertical suites connected via our documented `vamoon.module.v1` / `vamoon.pack.v1` / MCP protocols in your own repository may use **any open-source or commercial license you choose**.

---

## Why VaMoon Core Instead of Headless Playwright MCP?

Most browser automation MCP servers force a painful trade-off: spawn disposable headless browsers that wipe your logins every session, or hijack your active window while dumping 3,800+ tokens of noisy DOM trees into every prompt.

| Capability | Playwright / Puppeteer MCP | Headless Browser-Use Agents | **VaMoon AI Browser Core** |
| :--- | :--- | :--- | :--- |
| **Persistent visible browser & real logins** | Ephemeral headless by default | Requires manual CDP attach | **Dedicated Electron desktop browser with isolated persistent identity spaces** |
| **Zero-disruption background execution** | Disrupts / steals active view | No interactive daily browsing shell | **Background tabs render off-top (`108/108` checks, `0` focus shifts)** |
| **Multi-agent concurrency safety** | None (agents overwrite each other) | Single-agent loop | **Per-tab `180s` lease + serial per-tab queue + cross-tab parallelism** |
| **Write safety & human kill switch** | None | Limited | **SHA-256 `request_id` receipt ledger + rolling archive + `OUTCOME_UNCERTAIN` auto-pause + 1-click Takeover** |
| **Token cost per page** | Raw DOM / full AXTree (`3,800+` tok) | Heavy repeated screenshot loops | **`mode: "interactive"` cuts tokens by `-93.5%` (`3,847 → 248`)** |
| **Multi-tab batch collection** | Sequential 1 tab at a time | Sequential loops | **`browser_collect_batch` reads up to 6 tabs in parallel (`-91.6%` tokens)** |
| **Live web video understanding** | Cannot inspect `<video>` streams | Manual workarounds | **`browser_video_read`: decoded frames + timed captions + local FFmpeg/Whisper** |
| **Extensibility & Suite SDK** | Ad-hoc prompt scraping | Monolithic scripts | **Frozen 3-layer `ModuleHost` + `ContextBus` + `vamoon.pack.v1` Suite SDK** |

---

## Measured Token Efficiency (`o200k_base`)

Measured locally with `tiktoken` (`o200k_base`) on real pages:

| Operation | Full Payload | Compact / Batch Mode | Token Reduction |
| :--- | ---: | ---: | ---: |
| Single page snapshot (`browser_snapshot`) | `3,847` tokens (`17.2 KB`) | **`248` tokens** (`0.8 KB`) via `mode: "interactive"` | **`-93.5%`** |
| Multi-tab summary (`browser_collect_batch`, 6 tabs) | `8,253` tokens (`36.6 KB`) | **`695` tokens** (`2.8 KB`) | **`-91.6%`** |

---

## 30-Second Uncut Live Window Recording

[![VaMoon Browser live window recording — background agent search while foreground never flickers](docs/va-commerce-browser-30s.gif)](https://github.com/thitrang20160-cell/va-commerce-browser/releases/download/v0.5.0/va-commerce-browser-screen-recording.mp4)

*[Download uncut 1080p screen recording MP4](https://github.com/thitrang20160-cell/va-commerce-browser/releases/download/v0.5.0/va-commerce-browser-screen-recording.mp4) — one continuous window capture with zero cuts (`108/108` foreground DOM checks unchanged).*

---

## Quick Start (30 Seconds)

### Option A: Official Desktop Installer (Includes VaMoon Core + Official Suites)
Download the signed/hardened Windows installer directly from [https://zeyuan-xinyi.com/download.html](https://zeyuan-xinyi.com/download.html) (no login required to download; sign in optionally via [https://zeyuan-xinyi.com/login.html](https://zeyuan-xinyi.com/login.html) to sync official cloud suites and cloud network assets).

### Option B: Run Pure VaMoon Core from Source (Node.js 22+)

```bash
git clone https://github.com/thitrang20160-cell/va-commerce-browser.git
cd va-commerce-browser
npm install
npm test
npm start
```

### Connect Your AI Agent in 1 Click
Click **MCP Connect** in the top bar (or run `npm run setup:mcp`) to auto-wire local loopback `127.0.0.1` MCP configs for **Antigravity, Claude Code, Codex, Cursor, Windsurf, or WorkBuddy** (with automatic `.bak` backup).

---

## Core MCP Toolset (Domain-Agnostic Kernel)

- **Identity & Tabs**: `browser_status`, `browser_profiles`, `browser_profile_check`, `browser_profile_switch`, `browser_tabs`, `browser_new_tab`, `browser_close_tab`, `browser_claim`, `browser_release`
- **Low-Token Reading & Parallel Collection**: `browser_navigate`, `browser_snapshot`, `browser_collect`, `browser_collect_batch`, `browser_screenshot`, `browser_wait`, `browser_downloads`
- **Idempotent Interaction & Safety**: `browser_click`, `browser_fill`, `browser_select`, `browser_press_key`, `browser_scroll`, `browser_upload`, `browser_receipt`, `browser_pause`, `browser_secret_copy`, `browser_secret_read`
- **Local Video Intelligence**: `browser_video_list`, `browser_video_read`, `browser_video_seek_frames`
- **Page Watch & Change Alerts**: `browser_watch_start`, `browser_watch_poll`, `browser_watch_list`, `browser_watch_stop`
- **Visual Surfaces & Modules**: `surface_open`, `surface_update`, `surface_layout`, `surface_wait_input`, `browser_module_list`, `browser_module_call`
- **Encrypted Local Mailbox**: `browser_mail_status`, `browser_mail_folders`, `browser_mail_search`, `browser_mail_read`, `browser_mail_draft`, `browser_mail_draft_read`, `browser_mail_request_send`, `browser_mail_send_status`, `browser_mail_reconcile`

---

## Contributing & Community

We welcome Pull Requests to VaMoon Core and new community vertical suites!
- Read [CONTRIBUTING.md](CONTRIBUTING.md)
- Read [docs/BUILD_A_SUITE.md](docs/BUILD_A_SUITE.md)
- Explore [`examples/hello-suite/`](examples/hello-suite/) and [`examples/hello-module/`](examples/hello-module/)
- Review [LICENSE](LICENSE) (`AGPL-3.0-only`) & [COMMERCIAL_LICENSE.md](COMMERCIAL_LICENSE.md)
