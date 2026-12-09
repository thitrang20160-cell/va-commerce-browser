# VA Commerce Browser for Antigravity

Connect Google Antigravity to **VaMoon AI Browser (VA Commerce Browser)** — a visible AI desktop browser dual-licensed under **AGPL-3.0 + Commercial License**, built for both general-purpose AI web automation and specialized cross-border e-commerce workflows.

## What this plugin includes

- **MCP Server (`va-commerce-browser_browser`)**: Zero-dependency cross-platform Node.js bridge connecting Antigravity to your local VA Commerce Browser loopback `/mcp` endpoint (`127.0.0.1`, authenticated via your local `runtime.json` Bearer token).
- **29 Standard Browser & E-Commerce MCP Tools**: Background tabs without stealing focus, 180-second per-tab multi-agent leases, `-93.5%` compact snapshots, parallel multi-tab previews, local video frame/caption/transcript reading, SHA-256 idempotent write receipts, and read-only multi-marketplace discovery across **Amazon US/UK/DE/FR/IT/ES/JP**, **TikTok Shop**, and **Temu**.
- **Workflow Skill (`/va-commerce-browser`)**: Guided multi-tab research, compact snapshot reading, product discovery, video inspection, and safe human-in-the-loop verification handling.
- **Safety Rules (`rules/AGENTS.md`)**: Protects against prompt injection from untrusted web pages, enforces idempotent receipt checks, and stops cleanly on CAPTCHA or sign-in walls.

## Prerequisites

1. **Node.js 18+** available on your `PATH`.
2. **VA Commerce Browser** desktop app installed and running on macOS, Windows, or Linux:
   - Download prebuilt installers from [GitHub Releases](https://github.com/thitrang20160-cell/va-commerce-browser/releases), or run from source following the [repository README](https://github.com/thitrang20160-cell/va-commerce-browser).

## Quick Start

1. Install and enable this plugin in Antigravity.
2. Launch **VA Commerce Browser**. The bridge automatically discovers your running browser via its standard local profile directory (`VA Commerce Browser OSS`).
3. Try one of the starter prompts on this plugin's card, or ask Antigravity:
   - *"List my open tabs in VA Commerce Browser and inspect the active product page."*
   - *"Run product discovery on Amazon DE for silicone organizers and summarize top candidates."*
   - *"Read the product video in my active VA Commerce Browser tab."*

### Custom profile directory (optional)

If you launch VA Commerce Browser with a custom `--data-dir`, set the `VA_BROWSER_DATA_DIR` environment variable to that folder so the bridge locates `runtime.json` automatically.

## Security & Privacy

- Connects strictly to `http://127.0.0.1:<port>` on your local machine — never relays browser sessions or cookies to external servers.
- Rejects non-loopback endpoints and requires the per-launch local Bearer token from `runtime.json`.
- Never bypasses CAPTCHAs or sign-in walls; pauses for direct human interaction inside the visible browser.

## License

Dual-licensed under **GNU AGPL-3.0-only** and **Commercial License** (`中山万木生光人工智能科技有限公司 / VaMoon AI`). Free for end users and personal/own-store operations; commercial OEM/rebranding or closed-source hosted SaaS requires a commercial license — see [LICENSE](../LICENSE) & [COMMERCIAL_LICENSE.md](../COMMERCIAL_LICENSE.md) (<https://zeyuan-xinyi.com>).
