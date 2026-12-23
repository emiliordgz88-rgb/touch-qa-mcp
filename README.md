# Let your AI agent test your phone app on Windows, no Mac needed

You're building a phone app with an AI agent like Claude Code, Codex or Cursor. You're on Windows, so there's no iPhone simulator, and your agent can't easily see what your app looks like on a phone or whether the swipes work.

This free, open source tool lets it see. Your agent opens your app at three iPhone sizes at once, taps, swipes and pinches it the way a person would, and gets back one picture:

![The same booking screen on three iPhone sizes, side by side](docs/three-sizes.png)

## Will it help you?

Yes, if your app opens in a web browser while you build it. If your agent gives you a link like `http://localhost:3000`, that's you. It helps most when:

- your app has swipes, drags, pinch to zoom, press and hold, or panels that slide up
- your agent says something is fixed, and you open it on your phone and it isn't
- every small change takes ages, because your agent writes a new test script each time it wants to look

It won't help with an app that only runs on the phone itself, such as one written in Swift. It also works on Linux and on a Mac.

## Set it up

You don't have to install it yourself. Copy this and paste it to your agent:

```text
Set up this tool for me: https://github.com/emiliordgz88-rgb/touch-qa-mcp
Clone it into a folder outside my project, add it to your MCP servers by following
its README, and tell me when to restart you.
```

You need [Node.js](https://nodejs.org) 22 or newer, [Git](https://git-scm.com) and Chrome (or Edge) on your computer. If one is missing, your agent can tell you.

After the restart, start your app and ask in your own words:

```text
Check my app on iPhone sizes. Swipe a row away, open the menu, and fix anything that looks wrong.
```

MCP is the standard way to give an AI agent a new tool. Once it's added, your agent uses it when it needs to look at your app. It runs on your own computer.

## What it can't do

It shows your app in Chrome at iPhone sizes with real touch. It is not a real iPhone: it can't show you the real keyboard, the notch, Safari's own bars, or how fast a phone is. Use it for every change while you build, and check on a real phone before you ship.

If you install Playwright's WebKit, it can also open your app in the engine Safari is built on.

## Swipes and pinches, frame by frame

A still picture can't show whether a swipe works. Your agent can record one and get only the moments where the screen changed, with the fingers drawn in:

![Top row: a stop is swiped out of the list and the map renumbers. Bottom row: two fingers zoom the map](docs/gestures.png)

Both pictures are real output, made on the [demo app](demo/index.html) in this repo.

# Details for your agent, and for developers

## Install

```bash
git clone https://github.com/emiliordgz88-rgb/touch-qa-mcp.git
```

There is no build step and nothing to `npm install`. Then add it to your agent, with the full path to where you cloned it.

### Claude Code

```bash
claude mcp add touch-qa -s user -- node /absolute/path/to/touch-qa-mcp/src/mcp.mjs
```

### OpenAI Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.touch-qa]
command = "node"
args = ["/absolute/path/to/touch-qa-mcp/src/mcp.mjs"]

[mcp_servers.touch-qa.env]
TOUCH_QA_URL = "http://localhost:3000"
```

### Cursor, and any other MCP client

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

Restart the agent afterwards. `TOUCH_QA_URL` is where your app runs; you can leave it out and give the address in each call.

Three extras are optional:

- Recorded gestures as one picture: Python 3 with Pillow (`pip install pillow`)
- Recorded gestures as an MP4: `ffmpeg`
- WebKit: `npm install playwright-core && npx playwright-core install webkit`

## Check a page in one call

The `touch_check` tool and this command do the same thing. This one made the first picture, with the demo running (`npm run demo`):

```bash
node src/check.mjs http://localhost:3000 "tap Book the ferry" "type Name = Ana Ruiz" "type Seats = 3"
```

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
