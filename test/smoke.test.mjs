// End-to-end verification for touch-qa-mcp:
// 1. Stdio MCP JSON-RPC protocol handshake, tool discovery, ping, and error handling.
// 2. Live headless Chrome mobile gestures (hold, pinch, drag, swipe, tap, type, state, motion recording).
// 3. Repository sanitization check ensuring zero private or unrelated project identifiers exist.

import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { check, parseStep } from '../src/check.mjs'
import { handle, closeAll } from '../src/engine.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEMO_HTML = readFileSync(path.join(ROOT, 'demo', 'index.html'), 'utf8')

function startDemoServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(DEMO_HTML)
    })
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({ server, url: `http://127.0.0.1:${port}/` })
    })
  })
}

test('MCP stdio JSON-RPC protocol: initialize, tools/list, ping, unknown method', async () => {
  const child = spawn(process.execPath, [path.join(ROOT, 'src', 'mcp.mjs')], {
    stdio: ['pipe', 'pipe', 'pipe'],
  })

  const responses = new Map()
  let buf = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    buf += chunk
    let idx
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim()
      buf = buf.slice(idx + 1)
      if (!line) continue
      const msg = JSON.parse(line)
      const waiter = responses.get(msg.id)
      if (waiter) {
        responses.delete(msg.id)
        waiter(msg)
      }
    }
  })

  const rpc = (id, method, params = {}) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`RPC timeout for ${method}`)), 5000)
    responses.set(id, (msg) => { clearTimeout(timer); resolve(msg) })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })

  try {
    const init = await rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {} })
    assert.equal(init.result.serverInfo.name, 'touch-qa-mcp')

    const list = await rpc(2, 'tools/list')
    const names = list.result.tools.map((t) => t.name)
    assert.equal(names.length, 14)
    for (const expected of ['touch_open', 'touch_look', 'touch_tap', 'touch_hold', 'touch_drag', 'touch_swipe', 'touch_pinch', 'touch_type', 'touch_scroll', 'touch_record', 'touch_state', 'touch_nav', 'touch_close']) {
      assert.ok(names.includes(expected), `Missing tool ${expected}`)
    }

    const pong = await rpc(3, 'ping')
    assert.deepEqual(pong.result, {})

    const missing = await rpc(4, 'unknown/method')
    assert.equal(missing.error.code, -32601)
  } finally {
    child.stdin.end()
    await new Promise((r) => child.once('exit', r))
  }
})

test('Live headless Chrome mobile gestures + state diffs + motion contact sheet', async () => {
  const { server, url } = await startDemoServer()
  const run = 'smoke'
  try {
    const opened = await handle(run, 'open', [url, 'pro-max', 'chrome'])
    assert.ok(opened.image && existsSync(opened.image), 'open should capture initial screenshot')
    assert.match(opened.text, /canvas: Interactive telemetry canvas/)
    assert.match(opened.text, /Open Sheet/)

    // Long press -> crosshair locks on canvas.
    await handle(run, 'hold', ['#canvas', '650'])
    let st = JSON.parse((await handle(run, 'state')).text)
    assert.equal(st.playground.crosshair, true, 'hold should lock crosshair')

    // Record motion while performing pinch spread, pan drag, swipe dismiss, and opening sheet.
    await handle(run, 'record', ['start'])

    await handle(run, 'pinch', ['#canvas', 'spread'])
    st = JSON.parse((await handle(run, 'state')).text)
    assert.ok(st.playground.zoom > 1.25, `expected zoom > 1.25 after pinch spread, got ${st.playground.zoom}`)

    await handle(run, 'drag', ['140,260', '280,260', '350'])
    st = JSON.parse((await handle(run, 'state')).text)
    assert.ok(st.playground.panX > 20, `expected panX > 20 after drag, got ${st.playground.panX}`)

    await handle(run, 'swipe', ['#swipe-card', 'left'])
    st = JSON.parse((await handle(run, 'state')).text)
    assert.equal(st.playground.cardDismissed, true, 'swipe left should dismiss card')

    await handle(run, 'tap', ['#open-sheet-btn'])
    st = JSON.parse((await handle(run, 'state')).text)
    assert.equal(st.playground.sheetOpen, true, 'tap should open bottom sheet')
    assert.ok(st.screen.dialogs.some((d) => /Gesture Inspector Sheet/i.test(d)), 'state should report open dialog')

    const rec = await handle(run, 'record', ['stop'])
    assert.match(rec.text, /Recorded \d+ frames/)
    if (rec.image) {
      assert.ok(existsSync(rec.image), 'contact sheet PNG should exist')
      assert.ok(statSync(rec.image).size > 5000, 'contact sheet PNG should be non-trivial')
    }

    // Close sheet and test text input + select dropdown.
    await handle(run, 'tap', ['#close-sheet-btn'])
    await handle(run, 'type', ['#note-input', 'verified ok'])
    await handle(run, 'type', ['#mode-select', 'Stress'])
    st = JSON.parse((await handle(run, 'state')).text)
    assert.equal(st.playground.sheetOpen, false)
    assert.equal(st.playground.note, 'verified ok')
    assert.equal(st.playground.mode, 'Stress')
  } finally {
    await closeAll()
    server.close()
  }
})

test('A check step says where its words end', () => {
  assert.deepEqual(parseStep('tap Open Sheet'), ['tap', 'Open Sheet'])
  assert.deepEqual(parseStep('type Your note = all good'), ['type', 'Your note', 'all good'])
  assert.deepEqual(parseStep('drag #a to 200,300'), ['drag', '#a', '200,300'])
  for (const bad of ['', 'tap', 'pinch #canvas', 'click Reset']) assert.throws(() => parseStep(bad), /isn't clear/)
})

test('One check: every phone size at once, by the words on the buttons', async () => {
  const { server, url } = await startDemoServer()
  try {
    const r = await check({ url, steps: ['tap Open Sheet', 'shot', 'tap Close Sheet', 'js document.title'] })
    assert.ok(r.ok, r.text)
    assert.equal(r.images.length, 2)
    for (const f of r.images) assert.ok(statSync(f).size > 5000)
    const missing = await check({ url, steps: ['tap Nonsense'], sizes: ['iphone'] })
    assert.equal(missing.ok, false)
    assert.match(missing.text, /Nothing on the screen says "Nonsense"\. On it: .*Open Sheet/)
  } finally {
    await closeAll()
    server.close()
  }
})

test('Touches still arrive on the page opened after a pinch', async () => {
  const { server, url } = await startDemoServer()
  try {
    await handle('after-pinch', 'open', [url, 'iphone', 'quiet'])
    for (let i = 0; i < 3; i++) {
      await handle('after-pinch', 'pinch', ['#canvas', 'spread'])
      await handle('after-pinch', 'goto', [url])
      await handle('after-pinch', 'tap', ['Open Sheet'])
      assert.equal(JSON.parse((await handle('after-pinch', 'state')).text).playground.sheetOpen, true)
    }
  } finally {
    await closeAll()
    server.close()
  }
})

test('Sanitization audit: zero private identifiers or unrelated project leaks', () => {
  const skip = new Set(['.git', 'node_modules', '.touch-qa-out'])
  const banned = [
    ['props', 'pal'].join(''),
    ['sports-', 'tradingview'].join(''),
    ['quant-', 'edge'].join(''),
    ['159.65.', '226.187'].join(''),
    ['C:\\Users\\', 'Rodri'].join(''),
    ['__pp', 'QA'].join(''),
    ['stv-', 'main'].join(''),
  ]

  const walk = (dir, acc = []) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(entry.name)) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full, acc)
      else if (!/\.(png|jpg|jpeg|mp4|ico)$/i.test(entry.name)) acc.push(full)
    }
    return acc
  }

  for (const file of walk(ROOT)) {
    const content = readFileSync(file, 'utf8').toLowerCase()
    for (const token of banned) {
      assert.equal(
        content.includes(token.toLowerCase()),
        false,
        `Found disallowed string "${token}" in ${path.relative(ROOT, file)}`
      )
    }
  }
})
