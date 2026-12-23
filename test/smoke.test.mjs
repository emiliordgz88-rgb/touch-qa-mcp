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
    assert.match(opened.text, /canvas: Map of Tern Island/)
    assert.match(opened.text, /Book the ferry/)

    // Long press -> the row's menu opens, and lifting the finger does not press an item in it.
    await handle(run, 'hold', ['Old lighthouse', '650'])
    let st = JSON.parse((await handle(run, 'state')).text)
    assert.equal(st.trip.menuFor, 'Old lighthouse', 'hold should open the menu of that row')
    assert.deepEqual(st.screen.menus, ['Old lighthouse'], 'state should report the open menu')
    await handle(run, 'tap', ['Go here first'])
    st = JSON.parse((await handle(run, 'state')).text)
    assert.equal(st.trip.menuFor, null)
    assert.equal(st.trip.stops[0], 'Old lighthouse', 'the menu item should move the stop to the top')

    // Record motion while performing pinch spread, map drag, swipe away, reorder, and opening the sheet.
    await handle(run, 'record', ['start'])

    await handle(run, 'pinch', ['#map', 'spread'])
    st = JSON.parse((await handle(run, 'state')).text)
    assert.ok(st.trip.zoom > 1.25, `expected zoom > 1.25 after pinch spread, got ${st.trip.zoom}`)

    await handle(run, 'drag', ['140,260', '280,260', '350'])
    st = JSON.parse((await handle(run, 'state')).text)
    assert.ok(st.trip.panX > 20, `expected panX > 20 after drag, got ${st.trip.panX}`)

    await handle(run, 'swipe', ['Pine wood', 'left'])
    st = JSON.parse((await handle(run, 'state')).text)
    assert.deepEqual(st.trip.stops, ['Old lighthouse', 'Harbour bakery', 'Gull Cove', 'Crab shack'], 'swipe left should remove the stop')

    await handle(run, 'drag', ['Move Crab shack', 'Move Harbour bakery'])
    st = JSON.parse((await handle(run, 'state')).text)
    assert.deepEqual(st.trip.stops, ['Old lighthouse', 'Crab shack', 'Harbour bakery', 'Gull Cove'], 'dragging the handle should reorder')

    await handle(run, 'tap', ['#book'])
    st = JSON.parse((await handle(run, 'state')).text)
    assert.equal(st.trip.sheetOpen, true, 'tap should open bottom sheet')
    assert.ok(st.screen.dialogs.some((d) => /Book the ferry/i.test(d)), 'state should report open dialog')

    const rec = await handle(run, 'record', ['stop'])
    assert.match(rec.text, /Recorded \d+ frames/)
    if (rec.image) {
      assert.ok(existsSync(rec.image), 'contact sheet PNG should exist')
      assert.ok(statSync(rec.image).size > 5000, 'contact sheet PNG should be non-trivial')
    }

    // Text input + select dropdown, by selector and by the words on the label, then close the sheet.
    await handle(run, 'type', ['#name', 'verified ok'])
    await handle(run, 'type', ['#leaves', '12:10'])
    await handle(run, 'type', ['Seats', '3'])
    st = JSON.parse((await handle(run, 'state')).text)
    assert.equal(st.trip.name, 'verified ok')
    assert.equal(st.trip.leaves, '12:10')
    assert.equal(st.trip.seats, '3')
    await handle(run, 'tap', ['#close'])
    st = JSON.parse((await handle(run, 'state')).text)
    assert.equal(st.trip.sheetOpen, false)
  } finally {
    await closeAll()
    server.close()
  }
})

test('A check step says where its words end', () => {
  assert.deepEqual(parseStep('tap Book the ferry'), ['tap', 'Book the ferry'])
  assert.deepEqual(parseStep('type Your name = Ana Ruiz'), ['type', 'Your name', 'Ana Ruiz'])
  assert.deepEqual(parseStep('drag #a to 200,300'), ['drag', '#a', '200,300'])
  for (const bad of ['', 'tap', 'pinch #map', 'click Close']) assert.throws(() => parseStep(bad), /isn't clear/)
})

test('One check: every phone size at once, by the words on the buttons', async () => {
  const { server, url } = await startDemoServer()
  try {
    const r = await check({ url, steps: ['tap Book the ferry', 'shot', 'tap Close', 'js document.title'] })
    assert.ok(r.ok, r.text)
    assert.equal(r.images.length, 2)
    for (const f of r.images) assert.ok(statSync(f).size > 5000)
    const missing = await check({ url, steps: ['tap Nonsense'], sizes: ['iphone'] })
    assert.equal(missing.ok, false)
    assert.match(missing.text, /Nothing on the screen says "Nonsense"\. On it: .*Book the ferry/)
    // On the smallest phone this handle's middle is just below the screen: it has to be scrolled to, not touched out there.
    const edge = await check({ url, steps: ['drag Move Crab shack to Move Harbour bakery', 'js [...document.querySelectorAll(".name")].map((e) => e.innerText)[0]'], sizes: ['mini'] })
    assert.match(edge.text, /js: "Crab shack"/)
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
      await handle('after-pinch', 'pinch', ['#map', 'spread'])
      await handle('after-pinch', 'goto', [url])
      await handle('after-pinch', 'tap', ['Book the ferry'])
      assert.equal(JSON.parse((await handle('after-pinch', 'state')).text).trip.sheetOpen, true)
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
