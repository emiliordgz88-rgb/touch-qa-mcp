#!/usr/bin/env node
// One call for what an agent would otherwise write a browser script for: open a page at every phone size at once, get to
// the state by the words on the buttons, and come back with one side-by-side picture, page errors, and the text.
//
//   node src/check.mjs http://localhost:3000 "tap Sign in" "type Email = a@b.co" shot "pinch #map spread"
//   touch_check { url: "/", steps: ["tap Sign in"] }                 (the same thing for an MCP client)
//
// Steps: tap <target> | hold <target> [ms] | type <target> = <text> | scroll down|up | swipe <target> left|right|up|down
// [px] | pinch <target> spread|squeeze | drag <from> to <to> | back | enter | reload | go <path> | wait <ms> | shot (one
// more picture here) | js <expression> (its value at each size). A target is the words on it or a CSS selector.
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from './drivers.mjs'
import { DEFAULT_URL, OUT_ROOT, SIZES, closeAll, handle, pageErrors, pageEval, pageShot, sharedChrome } from './engine.mjs'
import { LOOK } from './page.mjs'

export const PHONES = ['pro-max', 'iphone', 'mini']

/** A step's line as an engine command. Words may hold spaces, so each verb says where its words end. */
export function parseStep(line) {
  const s = String(line).trim(), [, verb, rest = ''] = /^(\S+)\s*([\s\S]*)$/.exec(s) ?? []
  const bad = (how) => { throw new Error(`Step "${s}" isn't clear. Write it as: ${how}`) }
  let m
  switch (verb?.toLowerCase()) {
    case 'tap': return rest ? ['tap', rest] : bad('tap Sign in')
    case 'hold': m = /^(.+?)(?:\s+(\d+))?$/.exec(rest); return m ? ['hold', m[1], m[2] ?? '700'] : bad('hold Photo 700')
    case 'type': m = /^(.+?)\s*=\s*(.*)$/.exec(rest); return m ? ['type', m[1], m[2]] : bad('type Email = a@b.co')
    case 'scroll': return /^(down|up)?$/.test(rest) ? ['scroll', rest || 'down'] : bad('scroll down')
    case 'swipe': m = /^(.+?)\s+(left|right|up|down)(?:\s+(\d+))?$/.exec(rest); return m ? ['swipe', m[1], m[2], ...(m[3] ? [m[3]] : [])] : bad('swipe Inbox left')
    case 'pinch': m = /^(.+?)\s+(spread|squeeze)$/.exec(rest); return m ? ['pinch', m[1], m[2]] : bad('pinch #map spread')
    case 'drag': m = /^(.+?)\s+to\s+(.+)$/.exec(rest); return m ? ['drag', m[1], m[2]] : bad('drag #handle to 200,300')
    case 'go': return rest ? ['goto', rest] : bad('go /settings')
    case 'wait': return /^\d+$/.test(rest) ? ['wait', rest] : bad('wait 500')
    case 'js': return rest ? ['js', rest] : bad('js document.title')
    case 'back': case 'enter': case 'reload': case 'shot': return [verb.toLowerCase()]
    default: return bad('tap, hold, type, scroll, swipe, pinch, drag, go, back, enter, reload, wait, shot or js')
  }
}

const lines = (text) => text.split('\n---\n')[0].split('\n').map((l) => l.replace(/^\[\d+\] /, '').trim())

/** Side by side, one CSS pixel to one, so 12 px text still reads. Drawn by the browser already open: no image library. */
async function sideBySide(pics, file) {
  const w = pics.reduce((n, p) => n + p.w + 16, 16), h = Math.max(...pics.map((p) => p.h)) + 56
  const d = await chrome('sheet', [Math.max(800, w), h], { host: await sharedChrome() })
  try {
    await d.eval(`(async () => { document.body.style.cssText = 'margin:0;background:#c9ced4;color:#1c2126;font:600 15px system-ui,sans-serif;display:flex;gap:16px;padding:0 16px'
      document.body.innerHTML = ${JSON.stringify(pics.map((p) => `<div><div style="height:40px;line-height:40px">${p.size}, ${p.w} x ${p.h}</div><img width="${p.w}" height="${p.h}" src="data:image/png;base64,${p.png.toString('base64')}"></div>`).join(''))}
      await Promise.all([...document.images].map((i) => i.decode())) })()`)
    writeFileSync(file, await d.shot())
  } finally { await d.kill() }
}

let calls = 0
/** Returns { text, images, ok }. A step that fails stops that size there; its picture shows where it got to. */
export async function check({ url = DEFAULT_URL, steps = [], sizes = PHONES, engine = 'chrome' } = {}) {
  const t0 = Date.now()
  const plan = steps.map(parseStep), at = new URL(url, DEFAULT_URL).href
  for (const s of sizes) if (!SIZES[s]) throw new Error(`No size "${s}". Sizes: ${Object.keys(SIZES).join(', ')}.`)
  await fetch(at).catch(() => { throw new Error(`Nothing answers at ${at}. Start your app first.`) })
  const id = `check-${process.pid}-${++calls}`, dir = path.join(OUT_ROOT, id)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const rows = await Promise.all(sizes.map(async (size) => {
    const run = `${id}-${size}`, row = { size, said: [], pics: [], errors: [] }
    const shoot = async () => {
      const png = await pageShot(run)
      writeFileSync(path.join(dir, `${size}-${row.pics.length + 1}.png`), png)
      row.pics.push({ size, w: SIZES[size][0], h: SIZES[size][1], png })
    }
    let step = 'open'
    try {
      const first = await handle(run, 'open', [at, size, engine, 'quiet'])
      if (first.text) row.said.push(first.text)
      for (const [k, [cmd, ...args]] of plan.entries()) {
        step = steps[k]
        if (cmd === 'shot') await shoot()
        else if (cmd === 'js') row.said.push(`js: ${JSON.stringify(await pageEval(run, args[0]))}`)
        else { const r = await handle(run, cmd, args); if (r.text) row.said.push(`${step}: ${r.text}`) }
      }
    } catch (e) { row.failed = `stopped at "${step}": ${e.message ?? e}` }
    try {
      await shoot()
      row.text = await pageEval(run, LOOK)
      row.errors = [...new Set(pageErrors(run))]
    } catch (e) { row.failed ??= `could not read the page: ${e.message ?? e}` }
    await handle(run, 'close').catch(() => {})
    return row
  }))

  const images = []
  for (let k = 0; k < Math.max(...rows.map((r) => r.pics.length)); k++) {
    const file = path.join(dir, `all-${k + 1}.png`)
    await sideBySide(rows.map((r) => r.pics[k]).filter(Boolean), file)
    images.push(file)
  }
  const out = [`${at}${steps.length ? ', then ' + steps.join(', ') : ''}. ${sizes.join(', ')}, ${((Date.now() - t0) / 1000).toFixed(1)} s.`]
  for (const r of rows) {
    if (r.failed) out.push(`FAILED on ${r.size}: ${r.failed}`)
    for (const s of r.said) out.push(`${r.size}: ${s}`)
    for (const e of r.errors) out.push(`PAGE ERROR on ${r.size}: ${e}`)
  }
  const lead = rows.find((r) => r.text)
  if (lead) {
    out.push(`On ${lead.size}:`, ...lines(lead.text).map((l) => '  ' + l))
    const has = new Set(lines(lead.text))
    for (const r of rows) {
      if (r === lead || !r.text) continue
      const only = lines(r.text).filter((l) => l && !has.has(l))
      if (only.length) out.push(`Only on ${r.size}: ${only.slice(0, 8).join(' | ')}`)
    }
  }
  out.push(`Pictures: ${images.join(', ')}`)
  return { text: out.join('\n'), images, ok: !rows.some((r) => r.failed || r.errors.length) }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [url, ...steps] = process.argv.slice(2)
  const r = await check({ url, steps }).catch((e) => ({ text: 'ERROR: ' + e.message, ok: false }))
  console.log(r.text)
  await closeAll()
  process.exit(r.ok ? 0 : 1)
}
