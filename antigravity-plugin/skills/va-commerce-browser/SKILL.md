---
name: va-commerce-browser
description: >-
  Control the user's visible VA Commerce Browser desktop app over MCP to read
  authenticated pages in background tabs, extract compact low-token snapshots,
  run 9-marketplace e-commerce product discovery (Amazon US/UK/DE/FR/IT/ES/JP,
  TikTok Shop, Temu), inspect embedded product videos, and check receipts. Use
  when the user asks to browse, research products, compare listings, read page
  videos, or automate workflows in VA Commerce Browser.
license: MIT
compatibility: >-
  Requires Node.js 18+ and the VA Commerce Browser desktop application running
  locally on macOS, Windows, or Linux.
---

# VA Commerce Browser Workflow

Use the bundled `va-commerce-browser_browser` MCP tools to work safely inside the user's visible desktop browser without disrupting their active foreground tab.

## Quick Workflow

1. **Check browser readiness and tabs**:
   - Call `browser_status` or `browser_tabs` first.
   - If the tool reports that VA Commerce Browser is not running, ask the user to launch the desktop app (or download it from `https://github.com/thitrang20160-cell/va-commerce-browser/releases`).
2. **Work in background tabs without stealing focus**:
   - For new URLs, call `browser_new_tab` (leave `activate` unset/false unless the user explicitly asks to bring the tab to the foreground).
   - Keep the returned `tab.id` for every subsequent call on that tab.
   - Automatic control is enabled by default: mutate an idle tab without `browser_claim` or `lease_token`; the browser acquires and renews control automatically. A tab held by another active agent remains busy. If `browser_status` reports `agent_control_automatic: false` or an older browser requires a token, use `browser_claim` and keep its `lease_token`. Explicitly claimed tabs can be released with `browser_release` when finished.
3. **Read pages with minimal token usage**:
   - Use `browser_snapshot` with `mode: "interactive"` (and optional `name_contains`) when you only need actionable refs.
   - Use `browser_collect` to read full text and links from background tabs without invalidating action refs, or `browser_collect_batch` to preview up to 6 tabs in parallel.
4. **Multi-marketplace product discovery**:
   - Call `browser_product_discover` on supported marketplaces (`amazon_us`, `amazon_uk`, `amazon_de`, `amazon_fr`, `amazon_it`, `amazon_es`, `amazon_jp`, `tiktok_shop`, `temu`).
   - Always preserve native marketplace currencies (`$`, `€`, `£`, `¥`) and report missing metrics as unknown rather than fabricating values.
5. **Inspect embedded videos**:
   - Call `browser_video_list` to discover players, then `browser_video_read` for timed frames, captions, and local audio transcripts without moving the user's playhead.
   - Use `browser_video_seek_frames` on a claimed tab to inspect exact timestamps.
6. **Reliable write actions and receipts**:
   - Use `browser_click`, `browser_fill`, `browser_select`, and `browser_press_key` strictly against refs from the latest snapshot.
   - On timeout or uncertain result, call `browser_receipt` to verify the previous outcome before ever repeating a mutating action.
7. **Human takeover and verification walls**:
   - If a marketplace or site presents a CAPTCHA, slider, 2FA, or sign-in wall, stop immediately and ask the user to complete it directly in VA Commerce Browser.
