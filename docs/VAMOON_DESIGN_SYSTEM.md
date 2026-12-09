# VaMoon desktop design system

`src/ui/design-tokens.css` is the shared authority for application surfaces. Arc Spaces informs the identity rail and quiet nested tabs; Linear informs density, typography and semantic states; macOS Sequoia informs porcelain surfaces and ambient shadows. Dia / Comet and Raycast inform the restrained, readily available action tools. No remote assets or fonts are required.

| Role | Light | Dark |
| --- | --- | --- |
| Canvas | `#f3f4f7` | `#0c0d11` |
| Rail | `#f7f8fa` | `#101218` |
| Sidebar | `#f8f9fb` | `#12141b` |
| Raised surface | `#ffffff` | `#181b24` |
| Subtle surface | `#f1f3f7` | `#1f2330` |
| Accent | `#4f5fe5` | `#7d8cff` |

Explicit `data-theme` wins; dark is the fallback. The Deck and detached header retain their light initial theme. The mailbox retains its existing light initial presentation. Legacy variables map to these tokens rather than defining another palette. Static preflight reports inline the same CSS under the existing script-free CSP.

Typography uses local "Segoe UI Variable Text", "Segoe UI", "Inter", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", then platform system fallbacks; Cascadia Mono / Consolas is reserved for code. No CDN or font download is used. Windows keeps native ClearType-friendly rendering (`-webkit-font-smoothing: auto; text-rendering: auto`). The semantic size tokens `--va-text-{xs,sm,base,md,lg,xl,2xl}` are 12/13/14/15/17/21/26px, with a strict 12px minimum and 14px primary text. Line-height tokens are 1.35/1.48/1.6. Normal dock rows use 400 weight and active rows 500. Numeric values use tabular figures. Text has three contrast levels; actions, errors, warnings and success use the shared accent/red/amber/green pairs.

Radii progress from 6px details, 8px controls, 11px inputs to 14px panels; pills use 999px. Use hairlines for separation, xs shadows for active tabs, sm for cards, md for hovering previews, lg for dialogs. Avoid stacking boxed actions inside boxed cards. Profile color appears as a 3px internal capsule and a 28px monogram.

`window.vaIcon(name, size)` builds static SVG nodes locally: 24px view box, 1.75px rounded stroke, currentColor, no fill, hidden from assistive technology. This weight follows the explicit implementation specification (the brief also describes the family as 1.5px). Buttons retain accessible names and existing selectors. User strings use text nodes only.

Scrollbars are 5px with transparent tracks. Motion is 140ms with `cubic-bezier(.16,1,.3,1)` and is disabled for reduced motion. Never animate text color during theme changes. Hover reveals emphasis, never clickability. Focus rings remain visible to keyboard users.

Native alignment is fixed: rail 68px, top chrome 96px, profile dock 256px (responsive 180–280px clamp), detached header 36px. UI changes must preserve IDs, action attributes, ARIA contracts, CSP and all approval gates. Verify real isolated Electron windows at 1024/1360/1600 widths and in both themes/locales; never restart the user's live process.
