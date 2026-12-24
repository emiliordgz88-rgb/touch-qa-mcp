#!/usr/bin/env node
// Zero-dependency stdio JSON-RPC MCP server for touch-qa-mcp.
// Works with Claude Code, Codex, Antigravity, Cursor, and any MCP client speaking stdio JSON-RPC.

import { tmpdir } from 'node:os'
import path from 'node:path'
import { check } from './check.mjs'
import { handle, closeAll, readImage, useOut } from './engine.mjs'

// "npx github:... setup" lands here too, because npx runs the command named like the package.
if (['setup', 'remove'].includes(process.argv[2])) {
  const { setup } = await import('./setup.mjs')
  const r = setup({ remove: process.argv[2] === 'remove' })
  console.log(r.text)
  process.exit(r.ok ? 0 : 1)
}

// An agent may start this in any folder, and several may run at once: each gets its own temporary folder.
if (!process.env.TOUCH_QA_OUT) useOut(path.join(tmpdir(), 'touch-qa-mcp', String(process.pid)))

const S = (description) => ({ type: 'string', description })
const N = (description) => ({ type: 'number', description })
const TARGET = S('Element target: the words on it (e.g. "Sign in"), item number from touch_look (e.g. "3"), CSS selector (e.g. "#map"), "screen", or "x,y" CSS pixels.')
const RUN = S('Browser session ID (default "main"). Use distinct names to run Chrome and Safari side by side.')

export const TOOLS = {
  touch_check: [
    'START HERE. Look at a page in one call: opens it at three iPhone sizes at once, gets to the state you want by the words on the buttons, waits until it has loaded, and returns one side-by-side picture, page errors, and the text. Use this instead of writing a browser script; use the other tools to feel out one gesture at a time.',
    {
      url: S('Full URL or relative path (defaults to TOUCH_QA_URL or http://localhost:3000).'),
      steps: { type: 'array', items: { type: 'string' }, description: 'In order, one action each: "tap Sign in", "type Email = a@b.co", "scroll down", "swipe Inbox left", "pinch #map spread", "hold Photo 700", "drag #handle to 200,300", "back", "go /settings", "wait 500", "shot" (one more picture here), "js <expression>" (its value at each size).' },
      sizes: { type: 'array', items: { type: 'string', enum: ['pro-max', 'iphone', 'mini', 'desktop', 'wide'] }, description: 'Default: the three phones.' },
      engine: { type: 'string', enum: ['chrome', 'safari'] },
    },
    [],
    null,
  ],
  touch_open: [
    'Open a URL in a fresh mobile or desktop browser and return numbered interactive elements plus a screenshot. Presets: pro-max (440x956), iphone (390x844), mini (375x667), desktop (1536x864), wide (1706x960). Engine: chrome (default: native CDP multi-touch + motion recording) or safari (Playwright WebKit for Safari-specific layout/sticky-bar/safe-area checks).',
    {
      url: S('Full URL or relative path (defaults to TOUCH_QA_URL or http://localhost:3000).'),
      size: { type: 'string', enum: ['pro-max', 'iphone', 'mini', 'desktop', 'wide'] },
      engine: { type: 'string', enum: ['chrome', 'safari'] },
      run: RUN,
    },
    [],
    (a) => ['open', ...(a.url ? [a.url] : []), a.size ?? 'pro-max', a.engine ?? 'chrome'],
  ],
  touch_look: ['Inspect the current viewport: returns numbered interactive elements plus a PNG screenshot.', { run: RUN }, [], () => ['look']],
  touch_tap: ['Tap a target with one finger (or click on desktop presets).', { target: TARGET, run: RUN }, ['target'], (a) => ['tap', a.target]],
  touch_hold: ['Press and hold a target (long press).', { target: TARGET, ms: N('Hold duration in ms (default 700).'), run: RUN }, ['target'], (a) => ['hold', a.target, a.ms ?? 700]],
  touch_drag: ['Drag one finger from one target to another (with optional initial press-and-hold).', { from: TARGET, to: TARGET, ms: N('Drag duration in ms (default 500).'), hold: N('Hold duration before drag starts in ms (default 0).'), run: RUN }, ['from', 'to'], (a) => ['drag', a.from, a.to, a.ms ?? 500, a.hold ?? 0]],
  touch_swipe: ['Quick one-finger flick across a target.', { target: TARGET, direction: { type: 'string', enum: ['left', 'right', 'up', 'down'] }, px: N('Distance in CSS px (default ~60% of target, at least 120 sideways or 240 up and down).'), run: RUN }, ['target', 'direction'], (a) => ['swipe', a.target, a.direction, ...(a.px ? [a.px] : [])]],
  touch_pinch: ['Two-finger pinch gesture on a target: spread (zoom in) or squeeze (zoom out).', { target: TARGET, how: { type: 'string', enum: ['spread', 'squeeze'] }, px: N('Wide finger span in CSS px (default ~70% of target up to 240).'), run: RUN }, ['target', 'how'], (a) => ['pinch', a.target, a.how, ...(a.px ? [a.px] : [])]],
  touch_type: ['Type into an input/textarea (replacing existing text) or pick a <select> option by label.', { target: TARGET, text: S('Text to enter or dropdown option label.'), run: RUN }, ['target', 'text'], (a) => ['type', a.target, a.text]],
  touch_scroll: ['Scroll the page (finger swipe on mobile presets, mouse wheel on desktop presets).', { direction: { type: 'string', enum: ['down', 'up'] }, target: TARGET, run: RUN }, ['direction'], (a) => ['scroll', a.direction, ...(a.target ? [a.target] : [])]],
  touch_record: ['Record motion in Chrome: call with action="start", run gestures, then action="stop" to receive a changed-frame contact sheet PNG (and MP4 if ffmpeg is installed).', { action: { type: 'string', enum: ['start', 'stop'] }, frames: N('With "stop": the most frames on the sheet (default 24). 12 or fewer are drawn larger.'), run: RUN }, ['action'], (a) => ['record', a.action, ...(a.frames ? [a.frames] : [])]],
  touch_state: ['Read DOM overlay state (dialogs, menus, toasts, running CSS animations, scrollY) plus any app-registered window.__touchQARegister readouts.', { run: RUN }, [], () => ['state']],
  touch_nav: ['Navigate to a URL/path, or perform "back", "reload", "enter", or "wait".', { to: S('URL/path, or "back", "reload", "enter", "wait".'), ms: N('Wait duration in ms when to="wait" (default 1000).'), run: RUN }, ['to'], (a) => (['back', 'reload', 'enter'].includes(a.to) ? [a.to] : a.to === 'wait' ? ['wait', a.ms ?? 1000] : ['goto', a.to])],
  touch_close: ['Close the browser session cleanly.', { run: RUN }, [], () => ['close']],
}

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')
const reply = (id, result) => send({ jsonrpc: '2.0', id, result })

async function callTool(id, name, args = {}) {
  const def = TOOLS[name]
  if (!def) return send({ jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${name}` } })
  try {
    if (name === 'touch_check') {
      const r = await check(args)
      return reply(id, { content: [{ type: 'text', text: r.text }, ...r.images.map((f) => ({ type: 'image', mimeType: 'image/png', data: readImage(f) }))], isError: !r.ok })
    }
    const [cmd, ...cmdArgs] = def[3](args)
    const res = await handle(String(args.run ?? 'main'), cmd, cmdArgs.map(String))
    const content = [{ type: 'text', text: res.text }]
    if (res.image) content.push({ type: 'image', mimeType: 'image/png', data: readImage(res.image) })
    reply(id, { content })
  } catch (e) {
    reply(id, { content: [{ type: 'text', text: 'ERROR: ' + (e.message ?? e) }], isError: true })
  }
}

// Chrome stays warm between calls, and closes after ten quiet minutes.
let quiet
const awake = () => { clearTimeout(quiet); quiet = setTimeout(closeAll, 600_000); quiet.unref() }

let buf = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buf += chunk
  let idx
  while ((idx = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, idx).trim()
    buf = buf.slice(idx + 1)
    if (!line) continue
    let m
    try { m = JSON.parse(line) } catch { continue }
    if (m.id === undefined) continue
    if (m.method === 'initialize') {
      reply(m.id, {
        protocolVersion: m.params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'touch-qa-mcp', version: '0.2.0' },
      })
    } else if (m.method === 'tools/list') {
      reply(m.id, {
        tools: Object.entries(TOOLS).map(([name, [description, properties, required]]) => ({
          name,
          description,
          inputSchema: { type: 'object', properties, required },
        })),
      })
    } else if (m.method === 'tools/call') {
      awake()
      callTool(m.id, m.params.name, m.params.arguments)
    } else if (m.method === 'ping') {
      reply(m.id, {})
    } else {
      send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } })
    }
  }
})

const shutdown = async () => { await closeAll(); process.exit(0) }
process.stdin.on('end', shutdown)
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
