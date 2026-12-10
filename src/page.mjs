// Page-injected instrumentation for touch-qa-mcp:
// 1. BOOT: exposes window.__touchQA readout registry, WebKit synthetic touch helper, and visible finger dots/trails.
// 2. LOOK: numbers all visible interactive elements ([data-qa="N"]) and returns a compact text map of the viewport.
// 3. STATE: reads open dialogs/sheets, menus, toasts, running CSS animations, scroll offset, and custom app readouts.

export const BOOT = String.raw`(() => {
  window.__touchQA = { enabled: true, readouts: {} }
  window.__touchQARegister = (name, fn) => { window.__touchQA.readouts[name] = fn }

  // WebKit desktop emulation has no CDP touch input: dispatch realistic TouchEvents aimed at the initial touch target.
  window.__qaTouch = (type, pts) => {
    const st = (window.__qaT ??= { target: null, last: [] })
    if (type === 'touchstart' && !st.target && pts[0]) {
      st.target = document.elementFromPoint(pts[0].x, pts[0].y) || document.body
    }
    const tgt = st.target || document.body
    const list = (ps) => document.createTouchList(
      ...ps.map((q) => document.createTouch(window, tgt, q.id ?? 0, q.x + scrollX, q.y + scrollY, q.x, q.y))
    )
    const same = (a, b) => (a.id ?? 0) === (b.id ?? 0)
    const changed = type === 'touchend'
      ? st.last
      : type === 'touchstart'
        ? pts.filter((p) => !st.last.some((l) => same(l, p)))
        : pts
    tgt.dispatchEvent(new TouchEvent(type, {
      bubbles: true, cancelable: true, composed: true,
      touches: list(pts), targetTouches: list(pts), changedTouches: list(changed),
    }))
    st.last = pts
    if (type === 'touchend') { st.target = null; st.last = [] }
  }

  // Soft translucent finger indicators and fading motion trails so vision models see exact touch geometry.
  const mountOverlay = () => {
    if (document.getElementById('touch-qa-fingers')) return
    const layer = document.createElement('div')
    layer.id = 'touch-qa-fingers'
    Object.assign(layer.style, {
      position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '2147483647',
    })
    document.documentElement.appendChild(layer)
    const dots = new Map()
    const getDot = (id) => {
      let d = dots.get(id)
      if (!d) {
        d = document.createElement('div')
        Object.assign(d.style, {
          position: 'absolute', width: '38px', height: '38px', margin: '-19px 0 0 -19px',
          borderRadius: '50%', background: 'rgba(233,165,59,0.34)',
          border: '2px solid rgba(255,255,255,0.78)', transition: 'opacity 140ms',
        })
        layer.appendChild(d)
        dots.set(id, d)
      }
      return d
    }
    const addTrail = (x, y) => {
      const t = document.createElement('div')
      Object.assign(t.style, {
        position: 'absolute', left: x + 'px', top: y + 'px',
        width: '10px', height: '10px', margin: '-5px 0 0 -5px',
        borderRadius: '50%', background: 'rgba(255,255,255,0.45)', transition: 'opacity 450ms',
      })
      layer.appendChild(t)
      setTimeout(() => { t.style.opacity = '0' }, 30)
      setTimeout(() => t.remove(), 520)
    }
    const sync = (e) => {
      const live = new Set()
      for (const t of e.touches) {
        live.add(t.identifier)
        const d = getDot(t.identifier)
        d.style.left = t.clientX + 'px'
        d.style.top = t.clientY + 'px'
        d.style.opacity = '1'
        if (e.type === 'touchmove') addTrail(t.clientX, t.clientY)
      }
      for (const [id, d] of dots) {
        if (!live.has(id)) {
          dots.delete(id)
          d.style.opacity = '0'
          setTimeout(() => d.remove(), 160)
        }
      }
    }
    for (const ty of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      addEventListener(ty, sync, { capture: true, passive: true })
    }
  }
  if (document.documentElement) mountOverlay()
  else addEventListener('DOMContentLoaded', mountOverlay)
})()`

export const LOOK = String.raw`(() => {
  const vh = innerHeight, vw = innerWidth
  document.querySelectorAll('[data-qa]').forEach((e) => e.removeAttribute('data-qa'))
  const visibleRect = (el) => {
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2) return null
    if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) return null
    const cs = getComputedStyle(el)
    if (cs.visibility === 'hidden' || +cs.opacity === 0) return null
    const cx = Math.min(Math.max(r.left + r.width / 2, 1), vw - 1)
    const cy = Math.min(Math.max(r.top + r.height / 2, 1), vh - 1)
    const top = document.elementFromPoint(cx, cy)
    if (top && top !== el && !el.contains(top) && !top.contains(el)) return null
    return r
  }
  const interactive = 'button, a[href], input, select, textarea, [role=button], [role=tab], [role=switch], [role=checkbox], [role=option], [role=menuitem], [role=link], summary, [data-qa-target], [onclick]'
  const lines = []
  let n = 0
  const done = new Set()
  const labelOf = (el) => (
    el.getAttribute('aria-label') || el.getAttribute('data-qa-target') || el.innerText || el.value || el.title || el.placeholder || ''
  ).replace(/\s+/g, ' ').trim().slice(0, 90)

  const walk = (node) => {
    if (node.nodeType === 3) {
      const t = node.textContent.replace(/\s+/g, ' ').trim()
      if (!t) return
      const p = node.parentElement
      if (!p || p.closest('[data-qa]') || !visibleRect(p)) return
      if (/^(SCRIPT|STYLE)$/.test(p.tagName)) return
      lines.push('  ' + t.slice(0, 120))
      return
    }
    if (node.nodeType !== 1) return
    const el = node
    if (el.id === 'touch-qa-fingers' || el.matches?.('svg, script, style')) return
    if (el.tagName === 'CANVAS' && visibleRect(el)) {
      if (!done.has(el)) {
        n++
        el.setAttribute('data-qa', n)
        done.add(el)
        lines.push('[' + n + '] canvas: ' + (labelOf(el) || 'interactive canvas'))
      }
      return
    }
    if (el.matches(interactive) && !done.has(el)) {
      const r = visibleRect(el)
      if (r && !el.disabled && el.getAttribute('aria-hidden') !== 'true') {
        n++
        el.setAttribute('data-qa', n)
        done.add(el)
        const role = el.getAttribute('role') || (
          el.tagName === 'A' ? 'link'
            : el.tagName === 'INPUT' ? (el.type === 'checkbox' ? 'checkbox' : 'field')
            : el.tagName === 'SELECT' ? 'dropdown'
            : el.tagName === 'TEXTAREA' ? 'field'
            : el.hasAttribute('data-qa-target') ? 'surface'
            : 'button'
        )
        let extra = ''
        if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
          extra = ' value="' + el.value + '"' + (el.placeholder ? ' hint="' + el.placeholder + '"' : '')
        }
        if (el.tagName === 'SELECT') {
          extra = ' chosen="' + (el.selectedOptions[0]?.text ?? '') + '" options: ' + [...el.options].map((o) => o.text).slice(0, 40).join(' | ')
        }
        const on = el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-checked') === 'true' || el.checked || el.getAttribute('aria-current') === 'page'
        lines.push('[' + n + '] ' + role + ': ' + labelOf(el) + extra + (on ? ' (on)' : ''))
        return
      }
    }
    if (/^H[1-3]$/.test(el.tagName) && visibleRect(el) && !el.classList.contains('sr-only')) {
      lines.push('# ' + labelOf(el))
      return
    }
    for (const c of el.childNodes) walk(c)
  }
  walk(document.body)

  let px = document.scrollingElement.scrollHeight - scrollY - vh
  for (const e of document.querySelectorAll('*')) {
    if (e.scrollHeight <= e.clientHeight + 4 || e.clientHeight < 200) continue
    if (!/(auto|scroll)/.test(getComputedStyle(e).overflowY)) continue
    px = Math.max(px, e.scrollHeight - e.scrollTop - e.clientHeight)
  }
  const below = Math.max(0, Math.round(px / vh * 10) / 10)
  const out = []
  for (const l of lines) if (out[out.length - 1] !== l) out.push(l)
  return out.join('\n') + '\n---\n' + (below > 0.05 ? 'More page below (about ' + below + ' screens). ' : 'Bottom of the page. ') + 'URL: ' + location.pathname + location.search
})()`

export const STATE = String.raw`(() => {
  const out = {}
  for (const [k, f] of Object.entries(window.__touchQA?.readouts ?? {})) {
    try { out[k] = f() } catch (e) { out[k] = 'readout failed: ' + e.message }
  }
  const label = (e) => (e.getAttribute('aria-label') || e.querySelector('h1,h2,h3')?.innerText || e.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 60)
  out.screen = {
    url: location.pathname + location.search,
    dialogs: [...document.querySelectorAll('[role=dialog], [aria-modal=true]')].filter((e) => getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden').map(label),
    menus: [...document.querySelectorAll('[role=menu], [role=listbox]')].filter((e) => getComputedStyle(e).display !== 'none').map(label),
    toasts: [...document.querySelectorAll('[role=status], [role=alert]')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean),
    animating: document.getAnimations().filter((a) => a.playState === 'running').length,
    pageScrollY: Math.round(scrollY),
  }
  return out
})()`
