// Core gesture, screenshot, state-diff, and motion-recording engine for touch-qa-mcp.

import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, appendFileSync, rmSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome, safari, startChrome } from './drivers.mjs'
import { FIND, LOADING, LOOK, STATE } from './page.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const DEFAULT_URL = process.env.TOUCH_QA_URL ?? 'http://localhost:3000'
export let OUT_ROOT = path.resolve(process.env.TOUCH_QA_OUT ?? path.join(process.cwd(), '.touch-qa-out'))
export const useOut = (dir) => { OUT_ROOT = path.resolve(dir) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Ease-out curve: finger starts moving immediately and decelerates cleanly into its stop.
const ease = (t) => 1 - Math.pow(1 - t, 2)

export const SIZES = {
  'pro-max': [440, 956],
  iphone: [390, 844],
  mini: [375, 667],
  desktop: [1536, 864],
  wide: [1706, 960],
}

const runs = new Map()

// One warm Chrome for every session: the second open skips the start-up.
let host = null
export async function sharedChrome() {
  if (host && !(await host.catch(() => null))?.alive()) host = null
  return (host ??= startChrome())
}

// Wait until the page has loaded and holds still. If it never does (12 s), the next look says what is still loading.
async function settle(run) {
  let last = '', steady = 0, now = null
  for (const t0 = Date.now(); Date.now() - t0 < 12_000;) {
    await sleep(100)
    now = await run.d.eval(LOADING).catch(() => null)
    if (!now) { steady = 0; continue }
    steady = !now.why && !now.moving && now.print === last ? steady + 1 : 0
    last = now.print
    if (steady >= 2) { run.loading = ''; return }
  }
  run.loading = now ? now.why : 'the page'
}

const stamp = (run, what) => {
  if (run.rec) run.events.push({ t: Date.now() / 1000, what })
}

// Target resolution:
// - "screen": center of the viewport
// - "x,y": CSS pixel coordinates
// - integer string ("1", "2"): [data-qa="N"] item from the latest look
// - words ("Sign in"): the element that says so, as a person would find it
// - CSS selector ("#map", ".sheet"): first matching element in the DOM
async function resolveTarget(run, target = 'screen') {
  const [W, H] = run.size
  if (!target || target === 'screen') return { x: W / 2, y: H / 2, w: W, h: H }
  const xy = /^(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)$/.exec(String(target).trim())
  if (xy) return { x: +xy[1], y: +xy[2], w: 0, h: 0 }

  const isIndex = /^\d+$/.test(String(target).trim())
  const bySelector = (selector) => run.d.eval(`(() => {
    let e = null
    try { e = document.querySelector(${JSON.stringify(selector)}) } catch { /* words, not a selector */ }
    if (!e) return null
    e.scrollIntoView({ block: 'nearest' })
    window.__qaAt = e
    const b = e.getBoundingClientRect()
    return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height, tag: e.tagName }
  })()`)
  if (isIndex) {
    const r = await bySelector(`[data-qa="${Number(target)}"]`)
    if (!r) throw new Error(`No item [${target}] on screen. Run touch_look again and pick a current item number.`)
    return r
  }
  if (/^[#.[]/.test(target)) {
    const r = await bySelector(target)
    if (!r) throw new Error(`Selector "${target}" did not match any element on screen.`)
    return r
  }
  // The words on it. It may still be on its way in, so give it 5 seconds.
  let f
  for (const t0 = Date.now(); ;) {
    f = await run.d.eval(`${FIND}(${JSON.stringify(String(target))})`)
    if (!f.none && !f.covered) return f
    if (f.none) { const r = await bySelector(String(target)); if (r) return r }
    if (Date.now() - t0 > 5000) break
    await sleep(200)
  }
  throw new Error(f.none ? `Nothing on the screen says "${target}". On it: ${f.none.join(' | ')}` : f.covered === 'the edge of the screen' ? `"${target}" is off the screen, and scrolling can't reach it.` : `"${target}" is covered by "${f.covered}".`)
}

// Multi-finger touch path runner (~60 Hz). Second finger lands 30 ms after first to mimic human touch.
async function fingers(d, paths, ms = 450, hold = 0) {
  const at = (p, u) => [p[0][0] + (p[1][0] - p[0][0]) * u, p[0][1] + (p[1][1] - p[0][1]) * u]
  const pts = (u) => paths.map((p, id) => { const [x, y] = at(p, u); return { x, y, id } })
  await d.touch('touchstart', pts(0).slice(0, 1))
  if (paths.length > 1) { await sleep(30); await d.touch('touchstart', pts(0)) }
  if (hold) await sleep(hold)
  const steps = Math.max(2, Math.round(ms / 16))
  for (let k = 1; k <= steps; k++) {
    await sleep(16)
    await d.touch('touchmove', pts(ease(k / steps)))
  }
  await d.touch('touchend', [])
}

const readState = (run) => run.d.eval(STATE).catch(() => null)

function summarizeStateDiff(before, after) {
  if (!before || !after) return ''
  const parts = []
  if (before.screen?.pageScrollY !== after.screen?.pageScrollY) {
    parts.push(`pageScrollY ${before.screen?.pageScrollY} -> ${after.screen?.pageScrollY}`)
  }
  for (const key of Object.keys(after)) {
    if (key === 'screen') continue
    const a = JSON.stringify(before[key])
    const b = JSON.stringify(after[key])
    if (a !== b) parts.push(`${key}: ${b}`)
  }
  return parts.length ? `State changed: ${parts.join(' | ')}` : ''
}

async function runGesture(run, what, act) {
  const before = await readState(run)
  stamp(run, what)
  await act()
  await settle(run)
  const after = await readState(run)
  return look(run, what, summarizeStateDiff(before, after))
}

function tryPythonContactSheet(dir, frames) {
  const py = process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')
  try {
    const msg = execFileSync(py, ['-I', path.join(HERE, 'sheet.py'), dir, String(frames)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
    return { msg, image: path.join(dir, 'sheet1.png') }
  } catch {
    return { msg: 'Contact sheet skipped (install Python + Pillow to stitch changed frames into sheet1.png).', image: null }
  }
}

function tryFfmpegMp4(dir, list, nameFn) {
  const ff = process.env.FFMPEG ?? 'ffmpeg'
  const lines = []
  list.forEach((f, k) => {
    lines.push(`file '${nameFn(f, k).replace(/\\/g, '/')}'`)
    lines.push(`duration ${Math.max(0.001, (list[k + 1]?.t ?? f.t + 0.5) - f.t).toFixed(4)}`)
  })
  writeFileSync(path.join(dir, 'list.txt'), lines.join('\n'))
  try {
    execFileSync(ff, [
      '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0',
      '-i', path.join(dir, 'list.txt'),
      '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-r', '30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      path.join(dir, 'clip.mp4'),
    ], { stdio: 'ignore' })
    return path.join(dir, 'clip.mp4')
  } catch {
    return ''
  }
}

async function stopRecording(run, frames = 24) {
  const list = await run.d.record(false)
  run.rec = false
  if (list.length < 2) return { text: 'Recording stopped, but fewer than 2 frames were painted.' }
  run.recs = (run.recs ?? 0) + 1
  const dir = path.join(run.dir, `rec${run.recs}`)
  mkdirSync(dir, { recursive: true })
  const t0 = list[0].t
  const nameFn = (f, k) => path.join(dir, `${String(k).padStart(4, '0')}_${Math.round((f.t - t0) * 1000)}.jpg`)
  list.forEach((f, k) => writeFileSync(nameFn(f, k), Buffer.from(f.data, 'base64')))
  const events = run.events.splice(0).map((e) => ({ ms: Math.round((e.t - t0) * 1000), what: e.what }))
  writeFileSync(path.join(dir, 'events.json'), JSON.stringify(events, null, 2))

  const { msg: sheetMsg, image: sheetImg } = tryPythonContactSheet(dir, frames)
  const mp4 = tryFfmpegMp4(dir, list, nameFn)
  const secs = (list[list.length - 1].t - t0).toFixed(1)
  return {
    text: `Recorded ${list.length} frames over ${secs}s. ${sheetMsg}\nActions: ${events.map((e) => `${e.ms}ms ${e.what}`).join('; ') || 'none'}\nFolder: ${dir}${mp4 ? `\nVideo: ${mp4}` : ''}`,
    image: sheetImg,
  }
}

export async function handle(runName, cmd, args = []) {
  if (cmd === 'open') {
    if (runs.has(runName)) { await runs.get(runName).d.kill(); runs.delete(runName) }
    const sizeKey = args.find((a) => SIZES[a]) ?? 'pro-max'
    const size = SIZES[sizeKey]
    const engine = args.includes('safari') ? safari : chrome
    const urlArg = args.find((a) => !SIZES[a] && !['safari', 'chrome', 'quiet'].includes(a))
    const targetUrl = urlArg ? new URL(urlArg, DEFAULT_URL).href : DEFAULT_URL

    const d = await engine(runName, size, { host: engine === chrome ? await sharedChrome() : null })
    const dir = path.join(OUT_ROOT, runName)
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    const run = { d, dir, step: 0, size, baseUrl: targetUrl, events: [], rec: false, quiet: args.includes('quiet') }
    runs.set(runName, run)

    await d.nav(targetUrl)
    await settle(run)
    return look(run, `open ${targetUrl} (${d.kind}, ${size[0]}x${size[1]})`)
  }

  const run = runs.get(runName)
  if (!run) throw new Error('No browser open for this run. Call touch_open first.')
  const { d } = run
  const [W, H] = run.size

  if (cmd === 'close') { await d.kill(); runs.delete(runName); return { text: 'closed' } }
  if (cmd === 'look') return look(run, 'look')
  if (cmd === 'state') return { text: JSON.stringify(await readState(run), null, 2) }
  if (cmd === 'goto') {
    const dest = new URL(args[0], run.baseUrl).href
    stamp(run, `goto ${args[0]}`)
    await d.nav(dest)
    await settle(run)
    return look(run, `goto ${dest}`)
  }
  if (cmd === 'tap') {
    const { x, y } = await resolveTarget(run, args[0])
    return runGesture(run, `tap ${args[0]}`, () => d.tap(x, y))
  }
  if (cmd === 'hold') {
    const { x, y } = await resolveTarget(run, args[0])
    const ms = Number(args[1] ?? 700)
    return runGesture(run, `hold ${args[0]} (${ms}ms)`, () => d.tap(x, y, ms))
  }
  if (cmd === 'drag') {
    const a = await resolveTarget(run, args[0])
    const b = await resolveTarget(run, args[1])
    return runGesture(run, `drag ${args[0]} -> ${args[1]}`, () => fingers(d, [[[a.x, a.y], [b.x, b.y]]], Number(args[2] ?? 500), Number(args[3] ?? 0)))
  }
  if (cmd === 'swipe') {
    const t = await resolveTarget(run, args[0])
    const dir = args[1] ?? 'left'
    const tall = dir === 'up' || dir === 'down', way = dir === 'right' || dir === 'down' ? 1 : -1
    const [at, size, edge] = tall ? [t.y, t.h, H] : [t.x, t.w, W]
    const dist = Number(args[2] ?? Math.max(tall ? 240 : 120, Math.min(260, size * 0.6 || 200)))
    const within = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
    // The finger lands on the target, however small it is or close to the edge, and stays on the screen.
    const half = size ? Math.min(dist / 2, size * 0.4) : dist / 2
    const from = within(at - way * half, 4, edge - 4), to = within(from + way * dist, 4, edge - 4)
    return runGesture(run, `swipe ${args[0]} ${dir}`, () => fingers(d, [tall ? [[t.x, from], [t.x, to]] : [[from, t.y], [to, t.y]]], 260))
  }
  if (cmd === 'pinch') {
    const t = await resolveTarget(run, args[0])
    const how = args[1] ?? 'spread'
    const wide = Number(args[2] ?? Math.min(240, (t.w || W) * 0.7))
    const narrow = Math.round(wide / 2.5)
    const [g1, g2] = how === 'squeeze' ? [wide, narrow] : [narrow, wide]
    const pair = (g) => [[t.x - g / 2, t.y], [t.x + g / 2, t.y]]
    const a = pair(g1), b = pair(g2)
    return runGesture(run, `pinch ${args[0]} ${how}`, () => fingers(d, [[a[0], b[0]], [a[1], b[1]]], 450))
  }
  if (cmd === 'type') {
    const target = args[0], text = args.slice(1).join(' ')
    const { x, y, tag } = await resolveTarget(run, target)
    stamp(run, `type ${target}`)
    if (tag === 'SELECT') {
      const ok = await d.eval(`(() => {
        const e = window.__qaAt;
        const o = [...e.options].find((o) => o.text.trim().toLowerCase() === ${JSON.stringify(text.trim().toLowerCase())});
        if (!o) return false;
        e.value = o.value;
        e.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`)
      if (!ok) throw new Error(`Dropdown has no option matching "${text}".`)
    } else {
      await d.tap(x, y)
      await sleep(120)
      await d.eval(`(() => { const e = window.__qaAt; e.focus(); e.select?.(); })()`)
      await d.key('Backspace')
      if (text) await d.insert(text)
    }
    await settle(run)
    return look(run, `type ${target}`)
  }
  if (cmd === 'enter') { stamp(run, 'enter'); await d.key('Enter'); await settle(run); return look(run, 'enter') }
  if (cmd === 'scroll') {
    const down = (args[0] ?? 'down') !== 'up'
    stamp(run, `scroll ${down ? 'down' : 'up'}`)
    const at = args[1] ? await resolveTarget(run, args[1]) : null
    if (d.scroll) await d.scroll(down ? H * 0.45 : -H * 0.45, at?.x, at?.y)
    else {
      const y1 = down ? H * 0.75 : H * 0.3
      const y2 = down ? H * 0.3 : H * 0.75
      await fingers(d, [[[W - 20, y1], [W - 20, y2]]], 140)
    }
    await sleep(350)
    await settle(run)
    return look(run, `scroll ${down ? 'down' : 'up'}`)
  }
  if (cmd === 'wait') { await sleep(Math.min(10000, Number(args[0] ?? 1000))); return look(run, `wait ${args[0] ?? 1000}`) }
  if (cmd === 'record') {
    if (!d.record) throw new Error('Motion recording is Chrome-only. Open with engine="chrome" to record.')
    if ((args[0] ?? 'start') === 'start') {
      run.events.length = 0
      run.rec = true
      await d.record(true)
      return { text: 'Recording started. Perform gestures, then call touch_record(action="stop") for the motion contact sheet.' }
    }
    return stopRecording(run, args[1])
  }
  if (cmd === 'back') { stamp(run, 'back'); await d.eval('history.back()'); await settle(run); return look(run, 'back') }
  if (cmd === 'reload') { stamp(run, 'reload'); await d.reload(); await settle(run); return look(run, 'reload') }
  throw new Error(`Unknown command: ${cmd}`)
}

async function look(run, what, note = '') {
  if (run.loading) note = `${note ? note + ' ' : ''}STILL LOADING (${run.loading}): this is not the finished screen.`
  if (run.quiet) return { text: note }
  run.step++
  const file = path.join(run.dir, `${String(run.step).padStart(2, '0')}.png`)
  writeFileSync(file, await run.d.shot())
  const text = await run.d.eval(LOOK)
  const errs = run.d.errors.splice(0)
  appendFileSync(
    path.join(run.dir, 'log.txt'),
    `\n=== step ${run.step}: ${what} (${path.basename(file)})\n${note ? note + '\n' : ''}${text}\n${errs.length ? 'PAGE ERRORS: ' + errs.join(' | ') + '\n' : ''}`
  )
  return {
    text: `${note ? note + '\n' : ''}Screen ${run.step} (${file}):\n${text}${errs.length ? '\nPage error: ' + errs.join(' | ') : ''}`,
    image: file,
  }
}

export async function closeAll() {
  for (const r of runs.values()) await r.d.kill()
  runs.clear()
  ;(await host?.catch(() => null))?.kill()
  host = null
}

/** For check.mjs: run an expression in a session's page, take its picture, read its page errors. */
export const pageEval = (runName, expr) => runs.get(runName).d.eval(expr)
export const pageShot = (runName) => runs.get(runName).d.shot()
export const pageErrors = (runName) => runs.get(runName).d.errors.splice(0)

export const readImage = (file) => readFileSync(file).toString('base64')
