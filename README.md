# touch-qa-mcp

Check your phone app from Windows or Linux, without a Mac.

![The same booking screen on three iPhone sizes, side by side](docs/three-sizes.png)

```bash
node src/check.mjs http://localhost:3000 "tap Book the ferry" "type Name = Ana Ruiz" "type Seats = 3"
```

That one command made the picture above. It opened the [demo app](demo/index.html) at three iPhone sizes at once, tapped and typed by the words on the screen, waited until everything had loaded, and put the results side by side. It also prints any page errors and the text on the screen.

## The problem it solves

You are building a phone app or a mobile site on a computer that can't run the iOS Simulator. To see a change, your coding agent writes a throwaway browser script, runs it at one screen size, fixes the script, and does it again for the next size.

With this, the agent makes one call and gets all the sizes back in one picture. It works with anything that runs in a browser: a mobile site, a PWA, or the web part of a Capacitor or similar app. You can use it as an MCP server (Claude Code, Codex, Cursor and others) or from the command line.

## What it is, and what it isn't

It drives the Chrome you already have, at phone screen sizes, with real touch input: taps, holds, swipes, drags and two-finger pinches. If you install Playwright's WebKit, it can also open the page in the engine Safari is built on.

It does not replace a real iPhone. It doesn't run native iOS code, and it can't show you the real keyboard, the notch, Safari's own bars, or how fast a phone is. Use it for every change while you build, and check on a real phone before you ship.

## Seeing a gesture

A still picture can't show whether a swipe or a pinch feels right. `touch_record` films the gestures and returns only the frames where the screen changed, with the fingers drawn in:

![Top row: a stop is swiped out of the list and the map renumbers. Bottom row: two fingers zoom the map](docs/gestures.png)

This is the demo again: `touch_swipe` on "Old lighthouse", then `touch_pinch` on the map, with `touch_record` started before and stopped after (`frames: 8`).

## Try it

You need Node.js 22 or newer, and Chrome, Chromium or Edge.

```bash
git clone https://github.com/emiliordgz88-rgb/touch-qa-mcp.git
cd touch-qa-mcp
npm run demo
```

Then, in a second terminal:

```bash
node src/check.mjs http://localhost:3000 "hold Gull Cove" shot "tap Go here first"
```

There is nothing to install for this. Three extras are optional:

- Recorded gestures as one picture: Python 3 with Pillow (`pip install pillow`)
- Recorded gestures as an MP4: `ffmpeg`
- WebKit: `npm install playwright-core && npx playwright-core install webkit`

## Steps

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

## Connect it to your coding agent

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

### Any other MCP client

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

### Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `TOUCH_QA_URL` | `http://localhost:3000` | Base URL when `touch_open` is called without a full URL |
| `TOUCH_QA_OUT` | `./.touch-qa-out` | Directory where step screenshots, logs, and recordings are written |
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
src/engine.mjs        Gestures, targets, what changed, recording
src/drivers.mjs       Chrome (no dependencies) and optional Playwright WebKit
src/page.mjs          What runs inside the page: finger dots, the item list, finding things by their words
src/sheet.py          Puts recorded frames into one picture
demo/index.html       The demo app, a day trip planner
test/smoke.test.mjs   Drives the demo in real headless Chrome (npm test)
```

## License

[MIT](LICENSE)
