# touch-qa-mcp - Mobile UI and gesture testing for AI coding agents on Windows, no Mac required

An open source MCP server that lets Claude Code, Codex, Gemini, Grok Build or any other MCP client test a phone app while building it. One call opens the app at three iPhone sizes in parallel, runs real taps, swipes, drags and pinches, and returns a side-by-side screenshot, page errors and the text on screen.

![An agent pinches, swipes, taps and types on three iPhone sizes at once. The booking works on two and fails on the smallest, where the button is off the screen. After a fix, all three pass.](docs/demo.gif)

The recording is the tool running on the [demo app](demo/index.html), slowed down so you can follow the fingers. The bug is a booking sheet that starts at a fixed height: fine on two iPhones, but on the smallest one nobody can reach the button.

## Why use it

There is no iOS Simulator on Windows, so agents fall back on writing a throwaway browser script for every check, one screen size at a time. That is slow, and most of those scripts never test a swipe or a pinch. This replaces them with one tool call.

- **Every size at once.** Layout problems on the smaller phones show up in the same picture.
- **Real multi-touch.** Swipe to delete, drag to reorder, long press, pinch to zoom and bottom sheets are driven with native touch events in Chrome.
- **Targets by label.** Steps read like `tap Sign in` or `type Email = a@b.co`, so there are no selectors to maintain.
- **Motion you can inspect.** Record a gesture and get only the frames where the screen changed.

It works with anything that runs in a browser during development: web apps, PWAs, and the web layer of Capacitor or similar apps. Native Swift or Kotlin screens are out of scope. It also runs on Linux and macOS.

## Setup

Run this in your terminal, or paste it to your agent and let it run it:

```bash
npx -y github:emiliordgz88-rgb/touch-qa-mcp setup
```

It finds the coding agents on your computer and adds itself to each one: Claude Code, Codex, Gemini CLI, Antigravity, and Grok Build (the terminal version and the app that used to be Cursor). Then restart your agent. Run the same command again to update, or with `remove` in place of `setup` to take it out.

It needs [Node.js](https://nodejs.org) 22+, [Git](https://git-scm.com), and Chrome or Edge. If PowerShell says running scripts is disabled, use `npx.cmd` in place of `npx`.

With your dev server running, ask for a check:

```text
Check the inbox at all three iPhone sizes. Swipe a message away, open the menu, and fix any layout or gesture bugs.
```

## Gesture recording

The agent can also record a gesture and get it back as one picture. The white ring is where a finger landed, the blue dot is where it is now. Top row: swipe to delete. Bottom row: two-finger zoom.

![Top row: a stop is swiped out of the list and the map renumbers. Bottom row: two fingers zoom the map](docs/gestures.png)

## Limits

This is Chrome at iPhone sizes, not an iPhone. It won't show the on-screen keyboard, the notch, Safari's own bars or real device performance. An optional Playwright WebKit mode opens the app in the engine Safari is built on. Test on a real phone before you ship.

## What setup does

It copies the tool to `~/.touch-qa-mcp` and adds one entry called `touch-qa` to each agent's own settings file. Everything else in those files stays, and a file it can't read safely is left alone.

| Agent | Settings file |
| --- | --- |
| Claude Code | `~/.claude.json` |
| Codex | `~/.codex/config.toml` |
| Gemini CLI | `~/.gemini/settings.json` |
| Antigravity | `~/.gemini/config/mcp_config.json` |
| Grok Build in the terminal | `~/.grok/config.toml` |
| Grok Build app (formerly Cursor) | `~/.cursor/mcp.json` |

Agents that run in the cloud, such as Grok Bot, can't use it: they can't reach an app running on your computer.

For any other MCP client, clone this repo and add it by hand:

```json
{
  "mcpServers": {
    "touch-qa": {
      "command": "node",
      "args": ["/absolute/path/to/touch-qa-mcp/src/mcp.mjs"]
    }
  }
}
```

Three extras are optional:

- Recorded gestures as one picture: Python 3 with Pillow (`pip install pillow`)
- Recorded gestures as an MP4: `ffmpeg`
- WebKit: in `~/.touch-qa-mcp`, run `npm install playwright-core`, then `npx playwright-core install webkit`

## Check a page in one call

The `touch_check` tool and this command do the same thing. To see it catch the bug in the recording above, clone this repo, run `npm run demo`, and in a second terminal:

```bash
node src/check.mjs "http://localhost:3000/?bug" "tap Book the ferry" "type Name = Ana Ruiz" "tap Book 2 seats"
```

```text
FAILED on mini: stopped at "tap Book 2 seats": "Book 2 seats" is off the screen, and scrolling can't reach it.
```

Without `?bug`, it passes on all three.

It opens the page at every size at once, waits until everything has loaded, does the steps by the words on the screen, and returns one picture, any page errors, and the text on the screen.

### Steps

A check takes any number of steps, in order. A target is the words on it, or a CSS selector.

| Step | Example |
| --- | --- |
| Tap | `tap Sign in` |
| Type, or pick from a dropdown | `type Email = a@b.co` |
| Press and hold | `hold Photo 700` |
| Swipe | `swipe Inbox left` |
| Pinch | `pinch #map spread` or `pinch #map squeeze` |
| Drag | `drag #handle to 200,300` |
| Scroll | `scroll down` or `scroll up` |
| Move around | `go /settings`, `back`, `reload`, `enter` |
| Wait | `wait 500` |
| Take one more picture here | `shot` |
| Read a value at each size | `js document.title` |

If a step can't be done, the check stops there and lists what is on the screen instead. If the page never finishes loading, it says so.

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `TOUCH_QA_URL` | `http://localhost:3000` | Base URL when `touch_open` is called without a full URL |
| `TOUCH_QA_OUT` | a temporary folder; `./.touch-qa-out` for `check.mjs` | Directory where step screenshots, logs, and recordings are written |
| `CHROME_PATH` | auto-detected | Explicit path to Chrome / Chromium / Edge binary |
| `PYTHON` | `python` (Win) / `python3` | Python executable used for `src/sheet.py` |
| `FFMPEG` | `ffmpeg` | Optional `ffmpeg` executable for MP4 recording export |

## Tools

| Tool | Purpose |
| --- | --- |
| `touch_check` | Start here. Opens a page at three iPhone sizes at once, runs steps by the words on the buttons, and returns one side-by-side picture, page errors, and the text. |
| `touch_open` | Open a URL in `chrome` (default) or `safari` at a preset viewport (`pro-max`, `iphone`, `mini`, `desktop`, `wide`). |
| `touch_look` | Capture a screenshot and return the numbered interactive element map (`[1]`, `[2]`, …). |
| `touch_tap` | Single-finger tap (or mouse click on desktop presets). |
| `touch_hold` | Press and hold for `ms` (default `700`). |
| `touch_drag` | Single-finger drag from `from` to `to`, with optional `hold` before dragging. |
| `touch_swipe` | Fast directional flick (`left`, `right`, `up`, `down`) across a target. |
| `touch_pinch` | Two-finger pinch (`spread` to zoom in, `squeeze` to zoom out) on a target. |
| `touch_type` | Replace input/textarea text or select a `<select>` option by visible label. |
| `touch_scroll` | Scroll `down` or `up` (finger drag on mobile presets, mouse wheel on desktop). |
| `touch_record` | `action: "start"` then `"stop"` in Chrome to get the frames where the screen changed as one picture (and an MP4 if `ffmpeg` is present). `frames` sets how many; 12 or fewer are drawn larger. |
| `touch_state` | Read open dialogs, menus, toasts, running CSS animations, scroll offset, and custom app readouts. |
| `touch_nav` | Navigate to a URL/path, or run `"back"`, `"reload"`, `"enter"`, or `"wait"`. |
| `touch_close` | Shut down the browser session and clean up its temporary profile. |

### Targets

Every gesture tool accepts any of these:

- The words on it: `"Sign in"`
- The item number from the latest `touch_look` output: `"3"`
- A CSS selector: `"#map"`, `".bottom-sheet"`
- The middle of the screen: `"screen"`
- A point in CSS pixels: `"180,320"`

### Sizes

| Size | CSS pixels | Input |
| --- | --- | --- |
| `pro-max` *(default)* | `440 × 956` | Mobile touch (`2x` DPR, iPhone UA) |
| `iphone` | `390 × 844` | Mobile touch (`2x` DPR, iPhone UA) |
| `mini` | `375 × 667` | Mobile touch (`2x` DPR, iPhone UA) |
| `desktop` | `1536 × 864` | Desktop mouse + wheel (`1x` DPR) |
| `wide` | `1706 × 960` | Desktop mouse + wheel (`1x` DPR) |

## Optional: let your app say what changed

After each gesture the tool reports what changed on the page: open dialogs, menus, messages, scroll position. If you want it to report something only your app knows, register it anywhere in your frontend code:

```js
window.__touchQARegister?.('map', () => ({
  zoom: map.getZoom(),
  selected: map.selectedPlace?.name ?? null,
}))
```

Outside the tool this line does nothing.

## Files

```text
src/check.mjs         The one-call check: every size at once, one picture
src/mcp.mjs           The MCP server
src/setup.mjs         Adds it to the agents on this computer
src/engine.mjs        Gestures, targets, what changed, recording
src/drivers.mjs       Chrome (no dependencies) and optional Playwright WebKit
src/page.mjs          What runs inside the page: the drawn fingers, the item list, finding things by their words
src/sheet.py          Puts recorded frames into one picture
demo/index.html       The demo app, a day trip planner
test/smoke.test.mjs   Drives the demo in real headless Chrome (npm test)
```

## License

[MIT](LICENSE)
