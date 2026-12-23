# touch-qa-mcp

A lightweight, zero-dependency **Model Context Protocol (MCP)** server that gives AI coding agents real **multi-touch mobile gestures**, **changed-frame motion contact sheets**, and **Chrome + WebKit (Safari) switching** — from Windows, macOS, or Linux, with no Xcode simulator or physical phone required.

![Motion contact sheet captured by touch-qa-mcp showing two-finger pinch spread, single-finger drag pan, swipe-to-dismiss, and bottom-sheet tap](docs/demo-contact-sheet.png)

*Real output from `touch_record` on [`demo/index.html`](demo/index.html): two-finger pinch spread (`1.00x → 2.50x`), single-finger canvas drag (`0 → 140 px`), swipe-to-dismiss alert card, and opening a mobile bottom sheet — stitched into one changed-frame contact sheet with visible finger overlays and motion trails.*

---

## Why This Exists

- **Desktop browser MCPs** (like `@playwright/mcp` or Chrome DevTools MCP) are great for desktop clicks, forms, and accessibility trees, but don't expose native two-finger pinch gestures, eased touch paths, finger overlays, or motion contact sheets for vision models.
- **Native mobile harnesses** (like Maestro or `mobile-mcp`) drive real phones or simulators, which requires macOS + Xcode or physical devices.
- **`touch-qa-mcp`** sits cleanly in the middle for **gesture-heavy mobile web, PWA, and Capacitor apps**:
  1. **Native multi-touch over raw CDP** — dispatches real `Input.dispatchTouchEvent` paths at ~60 Hz with ease-out deceleration (`tap`, `hold`, `drag`, `swipe`, `pinch spread/squeeze`).
  2. **Vision-first feedback** — renders translucent finger dots and fading motion trails during touch events, plus numbered interactive element maps (`[1] button: Open Sheet`) on every step.
  3. **Motion contact sheets (`touch_record`)** — records Chrome screencast frames during a gesture sequence and stitches only the frames where pixels actually changed into a single timestamped grid PNG (plus MP4 if `ffmpeg` is available), letting a vision LLM audit animations and gesture responsiveness in a single image call.
  4. **Chrome + Safari WebKit switching** — run default headless Chrome for native multi-touch and recording, or pass `engine: "safari"` (via optional `playwright-core` WebKit) to catch WebKit-only sticky bar, font, and safe-area bugs.
  5. **Automatic state diffs** — every gesture snapshots before/after DOM state (open dialogs, menus, toasts, running CSS animations, scroll offset) plus any custom state your app registers via `window.__touchQARegister`.

---

## Requirements

- **Node.js 22+** (uses built-in `WebSocket` and `fetch`; zero runtime npm dependencies for Chrome mode)
- **Chrome, Chromium, or Microsoft Edge** installed locally (auto-discovered on Windows, macOS, and Linux; override with `CHROME_PATH`)
- **Optional add-ons:**
  - **Motion contact sheets:** Python 3 + Pillow (`pip install pillow`)
  - **MP4 clips:** `ffmpeg` on `PATH` (or `FFMPEG` env var)
  - **Safari WebKit engine:** `npm install playwright-core && npx playwright-core install webkit`

---

## Quick Start

```bash
git clone https://github.com/emiliordgz88-rgb/touch-qa-mcp.git
cd touch-qa-mcp
npm test
```

`npm test` boots a local HTTP server serving [`demo/index.html`](demo/index.html), verifies the stdio MCP JSON-RPC handshake, drives live headless Chrome through `hold`, `pinch`, `drag`, `swipe`, `tap`, `type`, and `record`, and checks that the contact sheet is stitched cleanly.

---

## One Call Instead of a Browser Script

```bash
node src/check.mjs http://localhost:3000 "tap Sign in" "type Email = a@b.co" shot "pinch #canvas spread"
```

`touch_check` is the same thing as an MCP tool. It opens the page at three iPhone sizes in parallel, waits until the page has loaded and holds still, and returns one side-by-side picture (plus one for every `shot`), page errors, and the text on screen. A step that can't be done says what is on the screen instead. The other tools are for feeling out one gesture at a time.

---

## Connecting to an AI Coding Client

### Claude Code (`.mcp.json` in your project root)

```json
{
  "mcpServers": {
    "touch-qa": {
      "command": "node",
      "args": ["/absolute/path/to/touch-qa-mcp/src/mcp.mjs"],
      "env": {
        "TOUCH_QA_URL": "http://localhost:3000"
      }
    }
  }
}
```

### OpenAI Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.touch-qa]
command = "node"
args = ["/absolute/path/to/touch-qa-mcp/src/mcp.mjs"]

[mcp_servers.touch-qa.env]
TOUCH_QA_URL = "http://localhost:3000"
```

### Antigravity / Standard Stdio MCP (`mcp_config.json`)

```json
{
  "mcpServers": {
    "touch-qa": {
      "command": "node",
      "args": ["/absolute/path/to/touch-qa-mcp/src/mcp.mjs"],
      "env": {
        "TOUCH_QA_URL": "http://localhost:3000"
      }
    }
  }
}
```

### Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `TOUCH_QA_URL` | `http://localhost:3000` | Base URL when `touch_open` is called without a full URL |
| `TOUCH_QA_OUT` | `./.touch-qa-out` | Directory where step screenshots, logs, and recordings are written |
| `CHROME_PATH` | auto-detected | Explicit path to Chrome / Chromium / Edge binary |
| `PYTHON` | `python` (Win) / `python3` | Python executable used for `src/sheet.py` |
| `FFMPEG` | `ffmpeg` | Optional `ffmpeg` executable for MP4 recording export |

---

## MCP Tools (14)

| Tool | Purpose |
| --- | --- |
| `touch_check` | **Start here.** Opens a page at three iPhone sizes at once, runs steps by the words on the buttons, and returns one side-by-side picture, page errors, and the text. |
| `touch_open` | Open a URL in `chrome` (default) or `safari` at a preset viewport (`pro-max`, `iphone`, `mini`, `desktop`, `wide`). |
| `touch_look` | Capture a screenshot and return the numbered interactive element map (`[1]`, `[2]`, …). |
| `touch_tap` | Single-finger tap (or mouse click on desktop presets). |
| `touch_hold` | Press and hold for `ms` (default `700`). |
| `touch_drag` | Single-finger drag from `from` to `to`, with optional `hold` before dragging. |
| `touch_swipe` | Fast directional flick (`left`, `right`, `up`, `down`) across a target. |
| `touch_pinch` | Two-finger pinch (`spread` to zoom in, `squeeze` to zoom out) on a target. |
| `touch_type` | Replace input/textarea text or select a `<select>` option by visible label. |
| `touch_scroll` | Scroll `down` or `up` (finger drag on mobile presets, mouse wheel on desktop). |
| `touch_record` | `action: "start"` then `"stop"` in Chrome to capture a changed-frame contact sheet PNG (and MP4 if `ffmpeg` is present). |
| `touch_state` | Read open dialogs, menus, toasts, running CSS animations, scroll offset, and custom app readouts. |
| `touch_nav` | Navigate to a URL/path, or run `"back"`, `"reload"`, `"enter"`, or `"wait"`. |
| `touch_close` | Shut down the browser session and clean up its temporary profile. |

### Target Addressing

Every gesture tool accepts any of four target forms:

- **Words** on the element, as a person would find it: `"Open Sheet"`
- **Item number** from the latest `touch_look` output: `"3"`
- **CSS selector**: `"#canvas"`, `".bottom-sheet"`
- **Viewport center**: `"screen"`
- **CSS pixel coordinates**: `"180,320"`

### Viewport Presets

| Preset | Viewport (CSS px) | Input Mode |
| --- | --- | --- |
| `pro-max` *(default)* | `440 × 956` | Mobile touch (`2x` DPR, iPhone UA) |
| `iphone` | `390 × 844` | Mobile touch (`2x` DPR, iPhone UA) |
| `mini` | `375 × 667` | Mobile touch (`2x` DPR, iPhone UA) |
| `desktop` | `1536 × 864` | Desktop mouse + wheel (`1x` DPR) |
| `wide` | `1706 × 960` | Desktop mouse + wheel (`1x` DPR) |

---

## Optional: Exposing App State Readouts

If you want `touch_state` (and automatic gesture diffs) to report internal state from your app — like chart zoom level, active tab, or modal state — register a small callback anywhere in your frontend code:

```js
window.__touchQARegister?.('chart', () => ({
  zoom: chart.getZoom(),
  panX: chart.getPanX(),
  crosshairActive: chart.isCrosshairVisible(),
}))
```

When the app runs outside `touch-qa-mcp`, optional chaining (`?.`) makes this a no-op with zero runtime cost.

---

## Architecture

Everything lives in six focused files:

```text
touch-qa-mcp/
├── src/
│   ├── mcp.mjs        # Stdio JSON-RPC 2.0 MCP server (14 tools)
│   ├── check.mjs      # The one-call check: every phone size at once, one side-by-side picture
│   ├── engine.mjs     # Gesture path math, target resolution, state diffs, recording orchestration
│   ├── drivers.mjs    # Raw CDP Chrome driver (zero deps) + optional Playwright WebKit driver
│   ├── page.mjs       # Page-injected finger overlay, numbered element mapper, DOM state reader
│   └── sheet.py       # Changed-frame contact-sheet stitcher (Python Pillow)
├── demo/
│   └── index.html     # Self-contained dark-mode gesture playground (pinch, drag, hold, swipe, sheet)
├── docs/
│   └── demo-contact-sheet.png
└── test/
    └── smoke.test.mjs # Protocol, live headless Chrome gestures, and sanitization tests
```

## License

[MIT](LICENSE)
