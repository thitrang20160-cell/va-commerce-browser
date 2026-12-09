# VA 电商AI浏览器 · VA Commerce Browser (`v1.2.1`)

## Export actions and expanded previews (v1.2.1)

Eight export/download surfaces provide **Open / Show in folder / Copy path**, including review HTML/PDF, CAD render PNG, monitoring/discovery CSV/JSON, project briefs and redacted diagnostics. Local exports also appear in Downloads. Direct opening is restricted to approved document/data formats; scripts, executables, links and paths outside managed folders are denied.

Use **Expand** (or double-click the CAD view) for an independent window: interactive STL with 3D/blueprint switching and PNG export; inert blueprint SVG zoom/pan; approved product-CDN images; or offline price/BSR/offers trends with full history and CSV/JSON export. Both languages and themes follow the application. No external MCP tool is added (still exactly 29). No live marketplace or paid API is needed for the isolated acceptance tests.

八处导出/下载统一提供「直接打开 / 打开文件夹 / 复制路径」，本地导出自动进入下载列表。模型、蓝图、商品大图与巡检趋势可在独立窗口放大查看，支持中英文与亮暗主题。工程包可打开或复制目录；过期模型仍可定位文件，但交互预览需重新生成当前草稿。安全校验拒绝目录穿越、符号链接与危险可执行文件。

## Daily product monitor (v1.2.0)

Use **Monitor** in the permanent browser toolbar, or **Add to monitor** on a boutique product. The independent window stores only bounded local metrics: up to 30 products, 180 snapshots per product and 200 alerts. It reads nine marketplaces without adding MCP tools. Daily checks use ±15% jitter; all attempts, including manual checks and restarts, respect a 60-minute minimum. Checks run in inactive owned tabs and defer while paused or business tasks are busy. Verification/sign-in stops the whole sweep and preserves the baseline; complete it manually and retry later.

Native-currency price, BSR and offers appear as offline SVG trends. Alerts cover offers, same-currency price, BuyBox, BSR and visible new 1–3 star reviews. Notifications can be muted; exports are CSV/JSON. No whole-page HTML or screenshots are retained by monitoring. Only currently visible page signals are available; fixture tests do not establish live site compatibility. The app must remain open. See [monitor acceptance](docs/MILESTONE_6_MONITOR_ACCEPTANCE.md).

## Multi-marketplace discovery (v1.1.0)

Select Amazon US/UK/DE/FR/IT/ES/JP, TikTok Shop or Temu in the discovery workbench, or use the existing `browser_product_discover` tool with an optional `marketplace` parameter. An existing `tab_id` auto-detects its URL. No MCP tools were added: the standard surface stays exactly 29.

Cards, gallery, reasons, CSV/JSON and boutique reports preserve origin and native currency (USD/GBP/EUR/JPY). Prices and costs are never implicitly converted. Lifetime sold totals do not become monthly sales. A CAPTCHA, slider, robot check or sign-in wall stops extraction; finish it manually and explicitly analyze again. Changed or virtualized markup may yield no results.

All origins reuse boutique shortlists, CAD drafts, 1688 prompts and offline reports. For a non-USD reference, explicitly enter a USD planning price before using the existing US/FBA economics model. Only Amazon US is supported by the current SellerStar collection pipeline; other origins cannot be selected or automatically submitted. Multi-marketplace shortlist ASIN conflicts are reported rather than overwriting existing work. Live platform access, local fee schedules are outside this release's local fixture acceptance. See [plugin contract](docs/PLUGIN_GUIDE.md) and [acceptance boundaries](docs/MILESTONE_6_PLUGINS_ACCEPTANCE.md).

[![License: AGPL-3.0-only | Commercial](https://img.shields.io/badge/License-AGPL--3.0--only%20%7C%20Commercial-14b8a6.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933.svg)](https://nodejs.org/)
[![MCP Tools](https://img.shields.io/badge/MCP-29%20Standard%20Tools-195f68.svg)](#complete-mcp-toolset-29-tools)
[![Platforms](https://img.shields.io/badge/Platforms-Windows%20%7C%20macOS%20%7C%20Linux-0f172a.svg)](https://github.com/thitrang20160-cell/va-commerce-browser/releases)
[![Token Savings](https://img.shields.io/badge/Snapshot%20Tokens--93.5%25-2dd4bf.svg)](#measured-token-efficiency-o200k_base)

**One visible desktop browser shared safely across Claude Code, Codex, Cursor, Windsurf, and any MCP client — with persistent real logins, zero-disruption background execution, 180s per-tab agent leases, `-93.5%` compact snapshots, local video reading, SHA-256 idempotent action receipts, built-in 1-click MCP Connectors modal, and a 50-line site extractor plugin host.**

> **中文简介（VA 电商AI浏览器）**：面向 AI Agent 与跨境电商团队的开源可见桌面浏览器（AGPL-3.0-only + 商业双协议）。让 Claude Code / Codex / Cursor / Windsurf 通过标准 MCP 共享同一个真实登录浏览器——**后台静默执行不抢前台、多 Agent 分标签页租约隔离、紧凑快照直省 93.5% Token、写操作 SHA-256 幂等回执、本机 FFmpeg/Whisper 读网页视频、客户授权式按需自装隔离运行环境（缺 CadQuery / FFmpeg / Whisper / 1688 依赖时弹窗征得同意→隔离自动安装→装完自动调用）、弹窗式双向产品 MCP 中介、AI 选品图文弹窗画廊、以及「💎 精品模式 / ⚡ 铺货模式」双模式 SOP 工作台**，支持深浅双主题与 **EN / 中文** 一键切换。

---

## v0.11.0: Focused SOP, offline 3D and design-patent recheck

- **Focused six-step SOP / 六步聚焦**: open the first unfinished step by default, switch using the stepper or compact summary rows, and expand all when needed.
- **Offline STL / 离线 3D**: drag to rotate, wheel to zoom, front/top/isometric presets, and a 1024×768 `render-iso.png` saved beside the draft. No CDN or added runtime download. Binary and ASCII STL up to 12 MiB / 100,000 triangles are supported.
- **Design-patent recheck / 改款图复查**: connect your own SafeSellAI MCP in Product Hub. Review the upload disclosure and current Scoin price, then confirm a budget. The client requests design patents only and saves hash-bound results in the model, factory RFQ and brief. Unknown outcomes stop further paid rechecks; repeat completed requests reuse the saved receipt.
- A gray **Not scanned / 未查成** result never means clearance. Similarity matches require manual review; the result is not a legal opinion. Changing the mesh or exported image invalidates the previous recheck.

Run `npm test` and `npm run test:milestone1` for local contract/desktop checks. Desktop checks use a separate temporary profile and disable GPU. Test scans use a local MCP fixture; they do not certify live provider availability or spend account credits.

## Official Brand Launch Film (`v1.2.1` · 66s · 1080p)

[![VaMoon AI Browser v1.2.1 Official Launch Film — Core Base -> Branch 01 Cross-Border Commerce -> Return to Core & Future Ecosystem](docs/va-commerce-browser-promo.gif)](https://zeyuan-xinyi.com/#launch-film)

**[▶ Watch Full 66s 1080p Launch Film with Audio](https://zeyuan-xinyi.com/#launch-film)** · **[Direct 1080p MP4](https://zeyuan-xinyi.com/assets/video/vamoon-ai-browser-v1.2.1-launch.mp4)** · **[Windows Installer (`v1.2.1`)](https://zeyuan-xinyi.com/downloads/VaMoon-AI-Browser-Setup-1.2.1.exe)**

*66-second official launch film (`1920×1080`, `30 fps`, stereo soundtrack): Act I introduces the general-purpose visible multi-agent AI browser core (`49` MCP tools, `-93.5%` compact snapshots, zero-focus-steal background execution, SHA-256 idempotent ledger, isolated profiles & dual-mode cloud network); Act II zooms into `Branch 01 · Cross-Border Commerce` (`packs/commerce`: 9-site discovery, 1688 sourcing, daily ASIN monitor, Boutique/Dropship SOP with 4 safety gates, offline 3D `.STL` & design-patent recheck, `Command Deck` multi-store API triage with `Dry-Run Diff`); Act III pulls back to `VaMoon Core` to reveal extensible future industry packs via `ModuleHost`.*

## 30-Second Uncut Live Window Recording

[![VA Commerce Browser live window recording — Codex searches Amazon US in a background tab while the foreground page never flickers](docs/va-commerce-browser-30s.gif)](https://github.com/thitrang20160-cell/va-commerce-browser/releases/download/v0.5.0/va-commerce-browser-screen-recording.mp4)

[Download uncut 1080p screen recording MP4](https://github.com/thitrang20160-cell/va-commerce-browser/releases/download/v0.5.0/va-commerce-browser-screen-recording.mp4)

*One continuous window capture with zero cuts. Codex calls MCP to search Amazon US in a background tab and inspects 30 live candidates (`B0D1QGKMY8`, `B0H1B86B75`, `B0CYT44JRK`) while the user's active tab never flickers or loses focus (`108/108` foreground DOM checks unchanged).*

---

## Why VA Commerce Browser Instead of Headless Playwright MCP?

Most browser automation MCP servers force a painful trade-off: spawn disposable headless browsers that wipe your logins every session, or hijack your active window while dumping 3,800+ tokens of noisy DOM trees into every prompt.

**VA Commerce Browser is built for real human + multi-agent daily work:**

| Capability | Playwright / Puppeteer MCP | Headless Browser-Use Agents | **VA 电商AI浏览器 (`v0.10.0`)** |
| --- | --- | --- | --- |
| **Persistent visible browser & real logins** | Ephemeral headless by default | Requires manual CDP attach | **Dedicated Electron desktop browser with persistent real profile** |
| **Zero-disruption background execution** | Disrupts / steals active view | No interactive daily browsing shell | **Background tabs render off-top (`108/108` checks, `0` focus shifts)** |
| **Multi-agent concurrency safety** | None (agents overwrite each other) | Single-agent loop | **Per-tab `180s` lease + serial per-tab queue + cross-tab parallelism** |
| **Write safety & human kill switch** | None | Limited | **SHA-256 `request_id` receipt ledger + rolling monthly archive + `OUTCOME_UNCERTAIN` auto-pause + 1-click Takeover** |
| **Token cost per page** | Raw DOM / full AXTree (`3,800+` tok) | Heavy repeated screenshot loops | **`mode: "interactive"` cuts tokens by `-93.5%` (`3,847 → 248`)** |
| **Multi-tab batch collection** | Sequential 1 tab at a time | Sequential loops | **`browser_collect_batch` reads up to 6 tabs in parallel (`-91.6%` tokens)** |
| **Live web video understanding** | Cannot inspect `<video>` streams | Manual workarounds | **`browser_video_read`: decoded frames + timed captions + local FFmpeg/Whisper (0 cloud audio uploads)** |
| **Extensibility & site extractors** | Ad-hoc prompt scraping | Monolithic scripts | **Clean Plugin Host (`src/plugin-host.js`) — write a custom site extractor in 50 lines** |
| **Setup & Localization** | Manual JSON editing | Python env + API wiring | **1-command `setup-mcp.mjs` installer + live `EN / 中文` UI + Win/Mac/Linux releases** |

---

## Measured Token Efficiency (`o200k_base`)

Measured locally with `tiktoken` (`o200k_base`) on real pages:

| Operation | Full Payload | Compact / Batch Mode | Token Reduction |
| --- | ---: | ---: | ---: |
| Single page snapshot (`browser_snapshot`) | `3,847` tokens (`17.2 KB`) | **`248` tokens** (`0.8 KB`) via `mode: "interactive"` | **`-93.5%`** |
| Multi-tab summary (`browser_collect_batch`, 6 tabs) | `8,253` tokens (`36.6 KB`) | **`695` tokens** (`2.8 KB`) | **`-91.6%`** |

---

## Six Production Engineering Advantages

1. **Multi-Agent Shared Kernel without Collisions**
   Claude Code, Codex, Cursor, Windsurf, and custom MCP clients connect simultaneously over **MCP stdio** or **Streamable HTTP** (`127.0.0.1` loopback with local token auth). Each tab enforces a **180-second exclusive lease** (`browser_claim` / `browser_release`), serializing mutations inside a tab while allowing parallel work across different tabs.
2. **True Background Rendering (`0` Focus Stealing)**
   Every tab runs in its own Electron `WebContentsView`. Background tabs stay off-top while executing CDP snapshots, form fills, searches, and video reads—your active foreground page stays completely untouched.
3. **Production-Grade Safety Ledger & Instant Human Takeover**
   Every mutating action (`browser_click`, `browser_fill`, `browser_select`, `browser_press_key`, `browser_upload`) requires a `request_id` and hashes arguments with **SHA-256**. Duplicate retries safely replay cached results (`0` double-clicks/double-orders); ambiguous submissions return `OUTCOME_UNCERTAIN` and automatically pause agent writes until you inspect and resume from the sidebar. The `v0.6.0` **Rolling Receipt Archive** keeps the newest 500 settled receipts + all pending/uncertain entries hot in `receipts.json` and rotates older history into monthly `receipts-archive-YYYYMM.jsonl` files for flat startup speed over years of use.
4. **Local-First Web Video & Audio Intelligence**
   `browser_video_list`, `browser_video_read`, and `browser_video_seek_frames` extract real rendered frames from active `<video>` players, parse timed `<track>` captions, and optionally invoke **local FFmpeg + local Whisper** to transcribe spoken audio without uploading private videos or audio to any third-party cloud.
5. **Default-Off Per-Origin Site Permissions**
   Clipboard writes (one-time 60s grant or remembered origin), camera, microphone, geolocation, notifications, and confirmed desktop screen sharing are all governed per origin and default to deny.
6. **Lightweight Plugin Host & Visual AI Discovery Gallery Modal**
   `v0.6.4` pairs the decoupled **Core MCP Browser Kernel** and **Site Plugins** (`src/plugin-host.js`) with a native **Visual Discovery Gallery Modal**: `oss-discovery` (`browser_product_discover`) reads up to 30 live Amazon US candidates with high-res product photos in the background, ranks the top 10 with transparent `eligible` / `needs_evidence` / `excluded` decisions, opens a master-detail visual gallery modal (2-column product photo cards + right-hand detailed preview with clickable direct Amazon URLs, KPI tiles & signals), and exports **CSV / JSON reports** in one click. Build your own Shopify, Jira, GitHub, or internal portal extractor in 5 minutes via [docs/PLUGIN_GUIDE.md](docs/PLUGIN_GUIDE.md).

---

## Quick Start (30 Seconds)

### Option A: Prebuilt Installers (Recommended)
Download prebuilt packages for **Windows (`.exe` / `.zip`)**, **macOS (`.dmg`)**, or **Linux (`.AppImage`)** from [GitHub Releases](https://github.com/thitrang20160-cell/va-commerce-browser/releases).

### Option B: Run from Source (Node.js 22+)

```bash
git clone https://github.com/thitrang20160-cell/va-commerce-browser.git
cd va-commerce-browser
npm ci
npm start
```

Switch **EN / 中文** live anytime from the top toolbar (auto-detects your OS language by default, or pass `--lang en` / `--lang zh-CN`).

---

## 1-Click Visual MCP Connectors Modal (Built-in UI + CLI)

Click **`MCP Connect`** in the top bar to open the centered **MCP Connectors** modal (with **Obsidian Dark** / **Porcelain Light** dual theme and live `EN / 中文` toggle):
- View your active loopback endpoint (`127.0.0.1:<port>`), loaded MCP tool count, and real-time `Active / Connected` client badges.
- **One-click Connect / Update / Disconnect** (with automatic `.bak` backup) for **Antigravity**, **Claude Code**, **Cursor**, **Windsurf**, **Claude Desktop**, and **Cline** — works even from prebuilt `.exe`/`.dmg`/`.AppImage` packages without a separate Node.js install.
- Copy the exact **Codex CLI** registration command, generic **MCP JSON**, or `/mcp` Streamable HTTP endpoint in one click.

Prefer the command line? Run the same engine via CLI:

```bash
# Preview changes without modifying any file
node scripts/setup-mcp.mjs --client antigravity --dry-run

# Auto-install into Antigravity, Claude Code, Claude Desktop, Cursor, Windsurf, or Cline
node scripts/setup-mcp.mjs --client antigravity
node scripts/setup-mcp.mjs --client claude-code
node scripts/setup-mcp.mjs --client cursor
node scripts/setup-mcp.mjs --client windsurf
node scripts/setup-mcp.mjs --client claude-desktop
node scripts/setup-mcp.mjs --client cline

# Print the exact Codex CLI registration command
node scripts/setup-mcp.mjs --client codex
```

### Google Antigravity Plugin (`antigravity-plugin/`)

This repository also ships a self-contained, zero-dependency Antigravity plugin bundle under [`antigravity-plugin/`](./antigravity-plugin) (`plugin.json`, cross-platform loopback MCP bridge, `/va-commerce-browser` workflow skill, and safety guardrails):

```bash
# Validate locally against the official Antigravity plugin schema
agy plugin validate --strict ./antigravity-plugin

# Install directly into your local Antigravity profile
agy plugin install ./antigravity-plugin
```

Or configure any MCP client manually:

```json
{
  "mcpServers": {
    "va_commerce_browser": {
      "command": "node",
      "args": ["/absolute/path/to/va-commerce-browser/src/bridge.js", "--client", "my-agent"]
    }
  }
}
```

### First Prompt to Try

> List my open browser tabs. Open the local demo page in a background tab, inspect its interactive controls with `mode: "interactive"`, fill the sample form using a `request_id`, and confirm the receipt without switching my foreground tab.

---

## Complete MCP Toolset (29 Tools)

| Category | Tools |
| --- | --- |
| **Tabs & Leases** | `browser_tabs`, `browser_new_tab`, `browser_close_tab`, `browser_claim`, `browser_release` |
| **Low-Token Reading** | `browser_navigate`, `browser_snapshot` (`interactive` / `full`), `browser_collect_batch` (up to 6 tabs), `browser_screenshot`, `browser_wait`, `browser_downloads` |
| **Idempotent Actions** | `browser_click`, `browser_fill`, `browser_select`, `browser_press_key`, `browser_scroll`, `browser_upload` |
| **Safety & Audit** | `browser_receipt`, `browser_pause` |
| **Native Video Observation** | `browser_video_list`, `browser_video_read`, `browser_video_seek_frames` |
| **Live Change Watches** | `browser_watch_start`, `browser_watch_poll`, `browser_watch_list`, `browser_watch_stop` |
| **Built-in Showcase Plugin** | `browser_product_discover` (Amazon US background discovery + transparent scoring + CSV/JSON export) |

---

## Build Your Own Site Extractor Plugin

Add structured MCP tools for any website (Shopify, Hacker News, Jira, GitHub Issues, ERP portals) in ~50 lines without modifying the browser kernel. See the step-by-step guide in [docs/PLUGIN_GUIDE.md](docs/PLUGIN_GUIDE.md).

---

## Security & Scope

- **Local-only trust boundary**: The browser binds exclusively to `127.0.0.1` with a per-profile loopback bearer token.
- **Prompt-injection hygiene**: Page extractors run inside isolated worlds and tag DOM payloads with `page_content_is_untrusted: true`.
- **Human-in-the-loop by design**: Login walls, MFA, CAPTCHAs, and high-stakes checkouts are never bypassed—agents pause and hand control to you in the visible window.

---

## Ecosystem & Commercial Add-ons

The browser kernel, 29-tool MCP protocol, local video reader, rolling receipt ledger, plugin host, and Amazon US read-only discovery plugin are dual-licensed under **AGPL-3.0-only** ([LICENSE](LICENSE)) and a **Commercial License** ([LICENSE-COMMERCIAL.md](LICENSE-COMMERCIAL.md)).

For cross-border e-commerce teams seeking turnkey commercial workflows on top of this kernel:
- **IP / Trademark / Patent Risk Screening**: Connect **SafeSellAI MCP** to inject verified compliance `risk` evidence directly into `browser_product_discover`.
- **Multi-Platform Collection & ERP Sync**: Private **SellerStar (塞星)** extensions plug into `src/plugin-host.js` for AliExpress / 1688 sourcing, variant gallery repair, and ERP batch queues.
- **Team Desktop AI Workspace & Managed Gateway**: **VaMoon** pairs natively with this browser for multi-seat enterprise deployment.

---

## Development & Testing

```bash
npm test
```

If VA Commerce Browser saves your agents tokens or stops headless browsers from wiping your logins, please consider leaving a **GitHub Star**!

## License / 开源与商业双协议

Copyright (c) 2026 **中山万木生光人工智能科技有限公司** (Zhongshan Wanmu Shengguang AI Technology Co., Ltd.).

- **Open Source**: [`AGPL-3.0-only`](LICENSE)
- **Commercial License**: [`LICENSE-COMMERCIAL.md`](LICENSE-COMMERCIAL.md) (Website: https://zeyuan-xinyi.com/ · Contact: `18025672068@163.com`)


### v0.12.0 SOP Autopilot

Run selected boutique steps, or screen a distribution batch into a human-confirmed safe pool. Durable checkpoints, per-operation SHA256 receipts, score/risk/budget/transfer gates, explicit restart resume. No new standard MCP tools. See [Milestone 2 acceptance](docs/MILESTONE_2_ACCEPTANCE.md) for setup, boundaries and reproducible isolated checks.

### v0.13.0 Boutique project review

Read MOQ, CNY price tiers, packed weight/dimensions and supplier evidence from the current sourcing detail page; challenges pause for manual completion. Editable review-driven CAD deltas feed model inputs and RFQ/briefs. A separate project board provides stage review, search, archive and offline HTML/A4 PDF reports with a price/ACOS sensitivity grid. FBA fees are transparent planning estimates with manual overrides. No additional standard MCP tools, real paid scans or listing writes are required. See [Milestone 3 acceptance](docs/MILESTONE_3_ACCEPTANCE.md).


### v0.14.0 — Guided setup and local runtime safety

A three-step, skippable first-run guide, removable fictional sample, disk preflight, resumable downloads with optional SHA-256, verified executable bindings and redacted diagnostics. The Product Hub supports up to 12 custom Streamable HTTP slots, templates, health checks and tool signatures. Tokens stay on this machine; standard MCP remains exactly 29 tools. No dependencies are installed without explicit approval. Use `--no-onboarding` or `VA_SKIP_ONBOARDING=1` for automation.

### v1.0.0 — Packaging and controlled updates (local acceptance)

`npm run dist:win`, `dist:mac`, and `dist:linux` use the checked-in OSS builder configuration. Targets are per-user Windows NSIS + ZIP, macOS Universal DMG + ZIP, and Linux AppImage. Tagged CI builds produce update manifests and SHA256 checksums, with optional signing/notarization secrets and unsigned fallback. This change is locally verified and awaits release review.

Packaged MCP connections use the bundled Node runtime, so system Node is not required. AppImage CLI resources are copied to a stable versioned local cache. The default OSS loopback port is 18774; if it is occupied, a free port is selected. Clients read the endpoint from their isolated profile's runtime file.

Settings provides Stable/Beta and Check for updates. A verified download lights the restart badge; ordinary app exit never installs it. Batch collection, active SOP, uncertain receipts and runtime installation hard-block restart. Channel changes clear update readiness, and same/older versions are rejected. `VA_SKIP_UPDATER=1` or `--no-updater` disables automatic checks for automation. No standard MCP tools were added. See [M5 acceptance and limits](docs/MILESTONE_5_ACCEPTANCE.md).
