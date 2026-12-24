// Dual browser drivers for touch-qa-mcp:
//   chrome  Headless Chrome over raw CDP: real native multi-touch events + frame-by-frame screencast recording.
//   safari  Playwright WebKit (iOS Safari's engine): catches WebKit-only layout, sticky bar, font, and safe-area bugs.

import { spawn } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { BOOT } from './page.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const KEYS = { Enter: 13, Backspace: 8, Escape: 27, Tab: 9 }

export function findChrome() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH
  const candidates = process.platform === 'win32'
    ? [
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
      ]
    : process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Chromium.app/Contents/MacOS/Chromium',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        ]
      : [
          '/usr/bin/google-chrome',
          '/usr/bin/google-chrome-stable',
          '/usr/bin/chromium',
          '/usr/bin/chromium-browser',
        ]
  for (const c of candidates) if (existsSync(c)) return c
  throw new Error('Could not find Chrome/Chromium/Edge. Set CHROME_PATH to your browser executable.')
}

/** Start one Chrome. Several phones can share it (chrome's `host`), each with its own empty storage. */
export async function startChrome(name = 'host') {
  const exe = findChrome()
  // A port the system says is free: two browsers on one port are one browser.
  const port = await new Promise((ok) => { const n = net.createServer().listen(0, '127.0.0.1', () => { const p = n.address().port; n.close(() => ok(p)) }) })
  const profile = path.join(tmpdir(), `touch-qa-${name}-${port}`)
  rmSync(profile, { recursive: true, force: true })

  const proc = spawn(exe, [
    `--remote-debugging-port=${port}`,
    '--headless=new',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    'about:blank',
  ], { stdio: 'ignore' })

  let version
  for (let i = 0; i < 80 && !version; i++) {
    try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json() } catch { await sleep(250) }
  }
  if (!version) {
    proc.kill()
    throw new Error('Chrome failed to start remote debugging session.')
  }
  return {
    url: version.webSocketDebuggerUrl,
    alive: () => proc.exitCode === null && !proc.killed,
    kill: () => {
      try { proc.kill() } catch {}
      setTimeout(() => { try { rmSync(profile, { recursive: true, force: true }) } catch {} }, 500).unref()
    },
  }
}

export async function chrome(name, [W, H], { host } = {}) {
  const own = host ? null : await startChrome(name)
  const ws = new WebSocket((host ?? own).url)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })

  let id = 0
  const waiting = new Map()
  const errors = []
  const frames = []
  let recording = false
  let send

  ws.onmessage = (m) => {
    const d = JSON.parse(m.data)
    if (d.id && waiting.has(d.id)) {
      const { res, rej, method } = waiting.get(d.id)
      waiting.delete(d.id)
      d.error ? rej(new Error(`${method}: ${d.error.message}`)) : res(d.result)
    } else if (d.method === 'Runtime.exceptionThrown') {
      errors.push(d.params.exceptionDetails?.exception?.description?.split('\n')[0] ?? 'page error')
    } else if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') {
      errors.push(String(d.params.args?.[0]?.value ?? 'console error').slice(0, 200))
    } else if (d.method === 'Page.screencastFrame') {
      if (recording) frames.push({ data: d.params.data, t: d.params.metadata.timestamp })
      send('Page.screencastFrameAck', { sessionId: d.params.sessionId }, d.sessionId)
    }
  }

  send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const i = ++id
    waiting.set(i, { res, rej, method })
    ws.send(JSON.stringify({ id: i, method, params, sessionId }))
  })

  const { browserContextId } = host ? await send('Target.createBrowserContext', { disposeOnDetach: true }) : {}
  const desk = W >= 768
  const cast = { format: 'jpeg', quality: 85, everyNthFrame: 1, maxWidth: W * (desk ? 1 : 2), maxHeight: H * (desk ? 1 : 2) }
  let targetId, sessionId
  const S = (m, p) => send(m, p, sessionId)
  const tab = async (extra = '') => {
    ;({ targetId } = await send('Target.createTarget', { url: 'about:blank', ...(host ? { browserContextId } : {}) }))
    ;({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }))
    await S('Page.enable')
    await S('Runtime.enable')
    await S('Page.addScriptToEvaluateOnNewDocument', { source: BOOT + extra })
    if (host) await S('Emulation.setFocusEmulationEnabled', { enabled: true })
    await S('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: desk ? 1 : 2, mobile: !desk })
    if (!desk) {
      await S('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
      await S('Emulation.setUserAgentOverride', { userAgent: IPHONE_UA })
    }
    if (recording) await S('Page.startScreencast', cast)
  }
  await tab()

  const evalIn = async (expression) => {
    const r = await S('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'eval failed')
    return r.result.value
  }

  let at = { x: 0, y: 0 }
  const mouse = (type, x, y, buttons) => S('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 })
  const touch = desk
    ? async (type, pts) => {
        if (pts[0]) at = pts[0]
        if (type === 'touchstart') { if (pts.length === 1) await mouse('mousePressed', at.x, at.y, 1) }
        else if (type === 'touchmove') await mouse('mouseMoved', at.x, at.y, 1)
        else await mouse('mouseReleased', at.x, at.y, 0)
      }
    : async (type, pts) => {
        if (type === 'touchstart' && pts.length === 1) felt = await touches()
        if (pts.length > 1) pinched = true
        await S('Input.dispatchTouchEvent', {
          type: { touchstart: 'touchStart', touchmove: 'touchMove', touchend: 'touchEnd' }[type],
          touchPoints: type === 'touchend' ? [] : pts,
        })
        // A touch the page never got must not read as "nothing changed".
        if (type === 'touchend' && felt !== null && await touches() === felt) throw new Error('The browser dropped this touch: the page never got it. Open the page again.')
      }
  let felt = null
  const touches = () => evalIn('window.__qaTouches ?? null').catch(() => null)

  // Once two fingers have been down, headless Chrome drops touches on the next page that tab loads. So that page gets a
  // new tab, with the old one's sessionStorage.
  let pinched = false
  const load = async (go, url) => {
    if (!pinched) return go()
    pinched = false
    const old = targetId
    const kept = await evalIn('JSON.stringify([location.origin, { ...sessionStorage }])').catch(() => '["",{}]')
    const to = url ?? await evalIn('location.href')
    await tab(`;(([at, all]) => { if (location.origin === at && !sessionStorage.length) Object.assign(sessionStorage, all) })(${kept})`)
    await send('Target.closeTarget', { targetId: old })
    return S('Page.navigate', { url: to })
  }

  return {
    kind: 'chrome',
    errors,
    eval: evalIn,
    shot: async () => Buffer.from((await S('Page.captureScreenshot', { format: 'png' })).data, 'base64'),
    touch,
    tap: async (x, y, ms = 40) => { await touch('touchstart', [{ x, y }]); await sleep(ms); await touch('touchend', []) },
    key: async (k) => {
      await S('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: KEYS[k] ?? 0, ...(k === 'Enter' ? { text: '\r' } : {}) })
      await S('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: KEYS[k] ?? 0 })
    },
    insert: (text) => S('Input.insertText', { text }),
    nav: (url) => load(() => S('Page.navigate', { url }), url),
    reload: () => load(() => S('Page.reload')),
    scroll: desk ? (dy, x = W / 2, y = H / 2) => S('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy }) : null,
    record: async (on) => {
      if (on) {
        frames.length = 0
        recording = true
        await S('Page.startScreencast', cast)
        return
      }
      await sleep(300)
      await S('Page.stopScreencast')
      recording = false
      // A busy computer can lag behind the page, so the recording always ends on the screen as it is now.
      const { data } = await S('Page.captureScreenshot', { format: 'jpeg', quality: 85 })
      return [...frames.splice(0), { data, t: Date.now() / 1000 }]
    },
    kill: async () => {
      if (host) await send('Target.disposeBrowserContext', { browserContextId }).catch(() => {})
      try { ws.close() } catch {}
      own?.kill()
    },
  }
}

export async function safari(name, [W, H]) {
  let webkit
  try { ({ webkit } = await import('playwright-core')) } catch {
    throw new Error('Safari WebKit engine requires playwright-core: npm i playwright-core && npx playwright-core install webkit')
  }
  const browser = await webkit.launch()
  const desk = W >= 768
  const ctx = await browser.newContext({
    viewport: { width: W, height: H },
    deviceScaleFactor: desk ? 1 : 2,
    isMobile: !desk,
    hasTouch: !desk,
    ...(desk ? {} : { userAgent: IPHONE_UA }),
  })
  await ctx.addInitScript(BOOT)
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e.message).split('\n')[0]))
  page.on('console', (m) => { if (m.type() === 'error' && !/Viewport argument key/.test(m.text())) errors.push(m.text().slice(0, 200)) })

  return {
    kind: 'safari',
    errors,
    eval: (expression) => page.evaluate(expression),
    shot: () => page.screenshot(),
    touch: (type, pts) => page.evaluate(([t, p]) => window.__qaTouch(t, p), [type, pts]),
    tap: async (x, y, ms = 40) => {
      if (ms <= 100 && !desk) return page.touchscreen.tap(x, y)
      if (desk) return page.mouse.click(x, y, { delay: ms })
      await page.evaluate(([t, p]) => window.__qaTouch(t, p), ['touchstart', [{ x, y }]])
      await sleep(ms)
      await page.evaluate(([t, p]) => window.__qaTouch(t, p), ['touchend', []])
    },
    key: (k) => page.keyboard.press(k),
    insert: (text) => page.keyboard.insertText(text),
    nav: (url) => page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => {}),
    reload: () => page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {}),
    scroll: (dy) => page.evaluate(([x, y, dy]) => {
      let e = document.elementFromPoint(x, y)
      while (e && e !== document.body && !(e.scrollHeight > e.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(e).overflowY))) e = e.parentElement
      ;(e && e !== document.body ? e : document.scrollingElement).scrollBy({ top: dy, behavior: 'smooth' })
    }, [W / 2, H / 2, dy]),
    record: null,
    kill: () => browser.close().catch(() => {}),
  }
}
