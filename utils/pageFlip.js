/**
 * PageFlipper - reader-agnostic page turn animation engine.
 *
 * The engine never renders book content itself. It works with two things:
 *  - the "live" element: the real reader view (epub iframes, pdf canvas, comic image)
 *  - a "snapshot": a static copy of the page that is visible right now, provided by the reader
 *
 * A turn works like this:
 *  1. Take a snapshot of the current page and lay it over (or under) the live view
 *  2. Move the live view to the new page while it is hidden behind the snapshot
 *  3. Animate the snapshot away (curl / slide / fade) revealing the live view
 *
 * The curl folds the page along a line. The folded part (the flap) is the page reflected across
 * that line, and it is never blank or see-through: it carries a second copy of real content.
 *  - Single page: the back of the sheet shows the page's own print through the paper (mirrored)
 *  - Two pages (spread): the back of the sheet is the page that comes next in the book, so it
 *    travels with the leaf around the spine and lands exactly where the live view shows it
 *
 * The fold only depends on how far the page is turned and where it was grabbed. Vertical finger
 * movement is ignored on purpose: it would swing the far end of the fold line up and down.
 */

const DURATIONS = {
  curl: 520,
  slide: 300,
  fade: 240
}

// Finger noise (px) that does not move the page
const DRAG_SLACK = 2
// Time constant (ms) of the smoothing between finger and page
const DRAG_SMOOTHING = 40
// How far the grabbed corner lifts at the middle of a turn, relative to the page height
const CORNER_LIFT = 0.1

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v))
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3)
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}

/**
 * Clip a convex polygon by the half plane (X - M) . n <= 0 (sign = -1) or >= 0 (sign = 1)
 * Sutherland-Hodgman with a single edge.
 */
function clipPolygon(points, M, n, sign) {
  const out = []
  const side = (p) => sign * ((p.x - M.x) * n.x + (p.y - M.y) * n.y)
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    const sa = side(a)
    const sb = side(b)
    if (sa >= 0) out.push(a)
    if ((sa >= 0 && sb < 0) || (sa < 0 && sb >= 0)) {
      const t = sa / (sa - sb)
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
    }
  }
  return out
}

function rectPoints(r) {
  return [
    { x: r.x0, y: r.y0 },
    { x: r.x1, y: r.y0 },
    { x: r.x1, y: r.y1 },
    { x: r.x0, y: r.y1 }
  ]
}

function toClip(poly) {
  // An empty polygon hides everything
  if (!poly || poly.length < 3) return 'polygon(0 0, 0 0, 0 0)'
  return `polygon(${poly.map((p) => `${p.x.toFixed(2)}px ${p.y.toFixed(2)}px`).join(', ')})`
}

function reflectPoint(p, M, n) {
  const d = 2 * ((p.x - M.x) * n.x + (p.y - M.y) * n.y)
  return { x: p.x - d * n.x, y: p.y - d * n.y }
}

function smoothstep(a, b, v) {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

/** rgb() of a hex color mixed with white or black */
function tint(hex, target, amount) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex || '')
  const rgb = m ? [1, 2, 3].map((i) => parseInt(m[i], 16)) : [255, 255, 255]
  return rgb.map((c) => Math.round(c + (target - c) * amount))
}

/** Moves a gradient strip so its left edge starts at point O and it extends in direction dir */
function placeStrip(el, O, dir, along, scale = 1) {
  el.style.transform = `matrix(${dir.x * scale},${dir.y * scale},${-dir.y},${dir.x},${O.x + dir.y * along},${O.y - dir.x * along})`
}

export default class PageFlipper {
  /**
   * @param {Object} opts
   * @param {HTMLElement} opts.host - positioned element (relative/absolute) that contains the live element
   * @param {() => HTMLElement} opts.getLive - returns the live content element
   * @param {() => ({el: HTMLElement, release?: Function}|null)} opts.getSnapshot - static copy of the current page
   * @param {() => ({el: HTMLElement, release?: Function}|null)} [opts.getBack] - second static copy of whatever the live
   *   element shows when it is called. Printed on the back of the turning page.
   * @param {() => HTMLElement} [opts.getSpine] - shading in the middle of a two-page spread. Lies below the turning page.
   */
  constructor({ host, getLive, getSnapshot, getBack, getSpine }) {
    this.host = host
    this.getLive = getLive
    this.getSnapshot = getSnapshot
    this.getBack = getBack
    this.getSpine = getSpine
    this.mode = 'curl'
    this.spread = false
    this.rtl = false
    this.paper = '#ffffff'
    this.isDarkPaper = false
    this.reducedMotion = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches

    this.active = null // current animation/drag session
    this.queue = Promise.resolve()
  }

  setMode(mode) {
    this.mode = mode || 'curl'
  }
  setSpread(spread) {
    this.spread = !!spread
  }
  setTheme({ paper, dark }) {
    if (paper) this.paper = paper
    this.isDarkPaper = !!dark
  }

  get busy() {
    return !!this.active
  }

  get effectiveMode() {
    if (this.reducedMotion && this.mode !== 'none') return 'fade'
    return this.mode
  }

  /**
   * Programmatic page turn (tap, volume key, keyboard, follow-along)
   * @param {'next'|'prev'} direction
   * @param {() => Promise} navigate - moves the live view to the new page
   * @param {string} [modeOverride] - e.g. 'fade' for jumps (table of contents, search, sync)
   */
  turn(direction, navigate, modeOverride) {
    // Rapid taps: finish the running animation immediately and continue
    if (this.active && !this.active.dragging) {
      this.active.skip = true
    }
    const run = async () => {
      const mode = modeOverride && this.effectiveMode !== 'none' ? modeOverride : this.effectiveMode
      if (mode === 'none' || !this.host) {
        await navigate()
        return
      }
      const session = this._setup(direction, mode)
      if (!session) {
        await navigate()
        return
      }
      try {
        this._render(session, 0)
        await Promise.race([navigate(), new Promise((r) => setTimeout(r, 1500))])
        await this._settled(session)
        await this._animate(session, 0, 1, DURATIONS[mode], mode === 'curl' ? easeInOutCubic : easeOutCubic)
      } finally {
        this._teardown(session)
      }
    }
    this.queue = this.queue.then(run, run)
    return this.queue
  }

  /**
   * Finger following drag
   * @returns {boolean} true if the drag was accepted
   */
  beginDrag(direction, point, { navigate, revert }) {
    const mode = this.effectiveMode
    if (this.active || mode === 'none' || mode === 'fade') return false
    const session = this._setup(direction, mode)
    if (!session) return false
    session.dragging = true
    session.revert = revert
    session.startX = point.x
    session.fingerX = point.x
    session.lastPoints = [{ x: point.x, t: performance.now() }]
    session.dragTarget = 0
    session.dragProgress = 0
    // The corner nearest to the finger leads. Fixed for the whole drag so the fold never swings.
    session.grab = clamp(((point.y - session.rect.top) / session.h) * 2 - 1, -1, 1)
    this._render(session, 0)
    session.navigatePromise = Promise.resolve()
      .then(navigate)
      .catch((error) => console.error('[PageFlipper] navigate failed', error))
      .then(() => this._settled(session))
    return true
  }

  updateDrag(point) {
    const s = this.active
    if (!s || !s.dragging) return
    const now = performance.now()
    s.lastPoints.push({ x: point.x, t: now })
    if (s.lastPoints.length > 6) s.lastPoints.shift()

    // Backlash filter: the page only moves once the finger really moved
    if (point.x > s.fingerX + DRAG_SLACK) s.fingerX = point.x - DRAG_SLACK
    else if (point.x < s.fingerX - DRAG_SLACK) s.fingerX = point.x + DRAG_SLACK
    else return

    const forwardSign = (s.direction === 'next') !== this.rtl ? -1 : 1
    // Finger distance for a full turn
    const full = s.spread ? s.w * 0.8 : s.w * 0.9
    s.dragTarget = clamp(((s.fingerX - s.startX) * forwardSign) / full, 0, 1)
    this._follow(s)
  }

  /** Ease the page towards the finger, one render per frame. Stops completely once it has arrived. */
  _follow(s) {
    if (s.following || !s.ready || !s.dragging) return
    s.following = true
    let last = performance.now()
    const step = (now) => {
      if (s.tornDown || !s.dragging) {
        s.following = false
        return
      }
      const dt = clamp(now - last, 1, 50)
      last = now
      const diff = s.dragTarget - s.dragProgress
      if (Math.abs(diff) < 0.0008) {
        s.dragProgress = s.dragTarget
        s.following = false
      } else {
        s.dragProgress += diff * (1 - Math.exp(-dt / DRAG_SMOOTHING))
      }
      this._render(s, s.dragProgress)
      if (s.following) requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }

  async endDrag() {
    const s = this.active
    if (!s || !s.dragging) return
    s.dragging = false
    const pts = s.lastPoints
    let velocity = 0
    if (pts.length >= 2) {
      const a = pts[0]
      const b = pts[pts.length - 1]
      // A finger that rested before lifting is not a flick
      if (performance.now() - b.t < 80) velocity = (b.x - a.x) / Math.max(1, b.t - a.t) // px per ms
    }
    const forwardSign = (s.direction === 'next') !== this.rtl ? -1 : 1
    const flick = velocity * forwardSign
    const commit = flick > 0.3 || (s.dragTarget > 0.3 && flick > -0.2)
    const mode = s.mode
    const base = DURATIONS[mode] || 300
    try {
      await s.navigatePromise
      const from = s.dragProgress
      if (commit) {
        await this._animate(s, from, 1, Math.max(120, base * (1 - from)), easeOutCubic)
      } else {
        await this._animate(s, from, 0, Math.max(120, base * from), easeOutCubic)
        if (s.revert) await s.revert()
      }
    } finally {
      this._teardown(s)
    }
    return commit
  }

  cancelAll() {
    if (this.active) {
      this.active.skip = true
      if (this.active.dragging) {
        this.active.dragging = false
        this._teardown(this.active)
      }
    }
  }

  destroy() {
    this.cancelAll()
    this.host = null
  }

  //
  // Internals
  //
  _setup(direction, mode) {
    const host = this.host
    const live = this.getLive?.()
    if (!host || !live) return null
    const rect = host.getBoundingClientRect()
    if (!rect.width || !rect.height) return null

    const snapshot = this.getSnapshot?.()
    if (!snapshot || !snapshot.el) return null

    const session = {
      direction,
      mode,
      host,
      live,
      snapshot,
      grab: 0.8,
      ready: false,
      rect,
      w: rect.width,
      h: rect.height,
      spread: this.spread,
      layers: [],
      adopted: [],
      skip: false
    }

    // Which element is the "front" (the paper that moves)?
    // forward: the snapshot (current page) peels/slides away revealing the live next page
    // backward single page curl / slide: the live previous page comes back over the snapshot
    // backward spread curl: the current left page (snapshot) turns over to the right
    const isNext = (direction === 'next') !== this.rtl
    session.isNext = isNext
    session.frontIsLive = !isNext && (mode === 'slide' || (mode === 'curl' && !this.spread))

    const layer = (z, extraStyle = '') => {
      const el = document.createElement('div')
      el.className = 'page-flip-layer'
      el.style.cssText = `position:absolute;left:0;top:0;width:${session.w}px;height:${session.h}px;pointer-events:none;z-index:${z};will-change:transform,clip-path;${extraStyle}`
      host.appendChild(el)
      session.layers.push(el)
      return el
    }

    session.liveStyleBackup = {
      transform: live.style.transform,
      clipPath: live.style.clipPath,
      position: live.style.position,
      zIndex: live.style.zIndex,
      boxShadow: live.style.boxShadow
    }
    if (getComputedStyle(live).position === 'static') live.style.position = 'relative'

    session.snapWrap = this._adopt(session, snapshot, session.frontIsLive ? 1 : 30, layer)
    session.snapWrap.style.background = this.paper
    live.style.zIndex = session.frontIsLive ? '20' : '2'

    if (mode === 'curl') {
      this._setupCurl(session, layer)
    } else if (mode === 'slide') {
      session.edgeShade = layer(35)
    }

    this.active = session
    return session
  }

  /**
   * Turn a static copy into a layer. Copies that already live inside the host (epub iframes) must not
   * be re-parented: moving an iframe in the DOM reloads it. They are used in place and restored later.
   */
  _adopt(session, copy, z, layer) {
    let el
    if (copy.el.parentNode === session.host) {
      el = copy.el
      session.adopted.push({ el, cssText: el.style.cssText })
      Object.assign(el.style, {
        position: 'absolute',
        left: '0px',
        top: '0px',
        width: session.w + 'px',
        height: session.h + 'px',
        overflow: 'hidden',
        pointerEvents: 'none',
        zIndex: String(z),
        willChange: 'transform, clip-path'
      })
    } else {
      el = layer(z)
      el.style.overflow = 'hidden'
      el.appendChild(copy.el)
    }
    return el
  }

  _setupCurl(s, layer) {
    const pw = s.spread ? s.w / 2 : s.w
    // Longer than any fold line can be
    const len = Math.ceil(Math.hypot(s.w, s.h) * 2)
    s.stripLen = len
    const strip = (parent, width, rgb, stops, z = 'auto') => {
      const el = document.createElement('div')
      const gradient = stops.map(([alpha, at]) => `rgba(${rgb},${alpha}) ${at}%`).join(', ')
      el.style.cssText = `position:absolute;left:0;top:0;width:${Math.ceil(width)}px;height:${len}px;transform-origin:0 0;pointer-events:none;will-change:transform,opacity;z-index:${z};background:linear-gradient(to right, ${gradient});`
      parent.appendChild(el)
      s.layers.push(el)
      return el
    }
    const dark = this.isDarkPaper
    const k = dark ? 1.7 : 1

    // Shadow in the gap between the lifted page and the page below
    s.underShade = strip(s.host, pw * 0.22, '0,0,0', [[0.3 * k, 0], [0.12 * k, 30], [0, 100]], 25) // prettier-ignore
    // Shadow the lifted page casts on the flat part of the page
    s.castSide = strip(s.host, 26, '0,0,0', [[0.24 * k, 0], [0.08 * k, 40], [0, 100]], 35) // prettier-ignore
    s.castEnd = strip(s.host, 26, '0,0,0', [[0.24 * k, 0], [0.08 * k, 40], [0, 100]], 35) // prettier-ignore

    // The back of the sheet: content copy (if there is one) below, paper and light on top
    s.blankBack = layer(39)
    s.blankBack.style.background = this.paper
    s.sheet = layer(41, 'overflow:hidden;')
    const paperBack = tint(this.paper, dark ? 255 : 0, dark ? 0.09 : 0.035)
    s.wash = document.createElement('div')
    s.wash.style.cssText = `position:absolute;inset:0;background:rgba(${paperBack},${s.spread ? 0 : 0.7});`
    s.sheet.appendChild(s.wash)
    // Crease shadow at the fold, then the light catching the bend
    const light = dark ? '255,255,255' : '0,0,0'
    s.crease = strip(s.sheet, pw * 0.1, '0,0,0', [[0.34 * k, 0], [0.1 * k, 35], [0, 100]]) // prettier-ignore
    s.bend = strip(s.sheet, pw * 0.7, light, [[0, 0], [0, 15], [dark ? 0.05 : 0, 30], [0, 55], [dark ? 0 : 0.07, 100]]) // prettier-ignore
    // Paper edge, keeps the sheet visible on dark themes where shadows are not
    s.sheetEdge = document.createElement('div')
    s.sheetEdge.style.cssText = `position:absolute;top:0;width:${pw}px;height:${s.h}px;left:0;box-sizing:border-box;border:1px solid ${dark ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.14)'};`
    s.sheet.appendChild(s.sheetEdge)

    // The spine shading is covered by the turning page. The page gets its own as it lands.
    const spine = s.spread ? this.getSpine?.() : null
    if (spine) {
      s.gutter = layer(42)
      const copy = spine.cloneNode(false)
      copy.style.zIndex = 'auto'
      s.gutter.appendChild(copy)
    }

    // Single page forward: the sheet is the page on screen right now. In every other case the sheet
    // shows content of the new page, which can only be copied after the live view moved.
    s.backAfterNavigate = s.spread || !s.isNext
    s.adoptLayer = layer
    if (!s.backAfterNavigate) this._attachBack(s)
  }

  _attachBack(s) {
    if (s.back || s.mode !== 'curl' || s.tornDown || !this.getBack) return
    s.backTriedAt = performance.now()
    const back = this.getBack()
    if (!back || !back.el) return
    s.backCopy = back
    s.back = this._adopt(s, back, 40, s.adoptLayer)
    s.back.style.background = this.paper
    s.back.style.clipPath = toClip(null) // until the next render places it
  }

  /** The live view shows the new page: finish the setup and let it paint before anything is revealed */
  async _settled(s) {
    if (s.tornDown) return
    if (s.backAfterNavigate) this._attachBack(s)
    await new Promise((resolve) => {
      const fallback = setTimeout(resolve, 100)
      requestAnimationFrame(() => {
        clearTimeout(fallback)
        resolve()
      })
    })
    s.ready = true
    if (s.dragging) this._follow(s)
  }

  _teardown(session) {
    if (!session || session.tornDown) return
    session.tornDown = true
    const live = session.live
    if (live && session.liveStyleBackup) {
      live.style.transform = session.liveStyleBackup.transform
      live.style.clipPath = session.liveStyleBackup.clipPath
      live.style.position = session.liveStyleBackup.position
      live.style.zIndex = session.liveStyleBackup.zIndex
      live.style.boxShadow = session.liveStyleBackup.boxShadow
    }
    session.layers.forEach((el) => el.remove())
    session.adopted.forEach(({ el, cssText }) => (el.style.cssText = cssText))
    for (const copy of [session.snapshot, session.backCopy]) {
      try {
        copy?.release?.()
      } catch (error) {
        console.error('[PageFlipper] release snapshot failed', error)
      }
    }
    if (this.active === session) this.active = null
  }

  _animate(session, from, to, duration, easing) {
    return new Promise((resolve) => {
      if (duration <= 0 || from === to) {
        this._render(session, to)
        return resolve()
      }
      let start = null
      const step = (now) => {
        if (session.tornDown) return resolve()
        if (start === null) start = now
        const t = session.skip ? 1 : clamp((now - start) / duration, 0, 1)
        const p = from + (to - from) * easing(t)
        this._render(session, p)
        if (t < 1) requestAnimationFrame(step)
        else resolve()
      }
      requestAnimationFrame(step)
    })
  }

  /** @param {number} p - progress of the turn, 0 = not started, 1 = done */
  _render(s, p) {
    if (s.tornDown) return
    if (s.mode === 'slide') return this._renderSlide(s, p)
    if (s.mode === 'fade') {
      s.snapWrap.style.opacity = String(1 - p)
      return
    }
    return this._renderCurl(s, p)
  }

  _renderSlide(s, p) {
    const w = s.w
    if (s.isNext) {
      s.snapWrap.style.transform = `translate3d(${-w * p}px,0,0)`
      s.live.style.transform = `translate3d(${w * (1 - p)}px,0,0)`
      this._edge(s, w * (1 - p) - 24, 'to right', p)
    } else {
      s.snapWrap.style.transform = `translate3d(${w * p}px,0,0)`
      s.live.style.transform = `translate3d(${-w * (1 - p)}px,0,0)`
      this._edge(s, w * p, 'to left', p)
    }
  }

  _edge(s, left, dir, p) {
    const el = s.edgeShade
    el.style.width = '24px'
    el.style.left = left + 'px'
    el.style.background = `linear-gradient(${dir}, transparent, rgba(0,0,0,${(0.18 * Math.sin(Math.PI * p)).toFixed(3)}))`
  }

  _renderCurl(s, p) {
    const W = s.w
    const H = s.h

    // Page geometry: the moving leaf hangs on the spine, its outer edge is at cornerX
    const cornerRight = s.spread ? s.isNext : true
    const leaf = s.spread ? (s.isNext ? { x0: W / 2, y0: 0, x1: W, y1: H } : { x0: 0, y0: 0, x1: W / 2, y1: H }) : { x0: 0, y0: 0, x1: W, y1: H }
    // Backward single page: the previous page unfolds back in (reverse of a forward turn)
    const fold = s.spread || s.isNext ? p : 1 - p
    const pw = leaf.x1 - leaf.x0
    const front = s.frontIsLive ? s.live : s.snapWrap
    const backLayers = [s.back, s.blankBack, s.sheet, s.gutter, s.underShade, s.castSide, s.castEnd]

    if (fold <= 0.0005) {
      // Flat page, nothing folded
      front.style.clipPath = ''
      backLayers.forEach((el) => el && (el.style.visibility = 'hidden'))
      // Iframes inside the copy are visible on their own, clip them too
      if (s.back) s.back.style.clipPath = toClip(null)
      return
    }
    // The copy for the back may still have been loading when the turn started
    if (!s.back && s.ready && performance.now() - (s.backTriedAt || 0) > 100) this._attachBack(s)

    // Pull corner C to P. The fold line is the perpendicular bisector of C-P.
    // The lift is small enough for the fold line to never cross the spine, so the page stays attached.
    const top = s.grab < 0
    const lift = Math.min(H * CORNER_LIFT, pw * 0.6) * Math.min(1, Math.abs(s.grab) * 1.4) * Math.sin(Math.PI * fold)
    const C = { x: cornerRight ? leaf.x1 : leaf.x0, y: top ? 0 : H }
    const P = { x: C.x + (cornerRight ? -2 : 2) * pw * fold, y: top ? lift : H - lift }
    const dist = Math.hypot(C.x - P.x, C.y - P.y)
    const n = { x: (C.x - P.x) / dist, y: (C.y - P.y) / dist } // points towards the corner (folded side)
    const M = { x: (C.x + P.x) / 2, y: (C.y + P.y) / 2 }

    const leafPts = rectPoints(leaf)
    const seam = { x: M.x - n.x * 0.6, y: M.y - n.y * 0.6 } // overlap hides the antialiased seam
    const folded = clipPolygon(leafPts, seam, n, 1)

    // What is left of the page that is being turned
    const flatPts = s.spread ? rectPoints({ x0: 0, y0: 0, x1: W, y1: H }) : leafPts
    front.style.clipPath = toClip(clipPolygon(flatPts, M, n, -1))

    // R: reflection across the fold line. In a spread the content of the back is printed the right
    // way round, which is a mirror around the spine first: at fold = 1 the two cancel out exactly.
    const md = M.x * n.x + M.y * n.y
    const r = { a: 1 - 2 * n.x * n.x, b: -2 * n.x * n.y, d: 1 - 2 * n.y * n.y, e: 2 * md * n.x, f: 2 * md * n.y }
    const mirror = s.spread
    const matrix = mirror ? `matrix(${-r.a},${-r.b},${r.b},${r.d},${r.a * W + r.e},${r.b * W + r.f})` : `matrix(${r.a},${r.b},${r.b},${r.d},${r.e},${r.f})`
    const toLocal = (pt) => (mirror ? { x: W - pt.x, y: pt.y } : pt)
    const clip = toClip(folded.map(toLocal))

    // Everything that is only there because the page is lifted is gone when it lies flat again
    const flattening = smoothstep(0.7, 1, fold)
    const landing = s.spread ? flattening : 0
    const content = s.back || s.blankBack
    s.blankBack.style.visibility = s.back ? 'hidden' : 'visible'
    for (const el of [content, s.sheet, s.gutter]) {
      if (!el) continue
      el.style.visibility = 'visible'
      el.style.transformOrigin = '0 0'
      el.style.transform = matrix
      el.style.clipPath = clip
    }

    // Light on the sheet, in the sheet's own coordinates
    const Ml = toLocal(M)
    const nl = mirror ? { x: -n.x, y: n.y } : n
    const half = s.stripLen / 2
    placeStrip(s.crease, { x: Ml.x - nl.x * 2, y: Ml.y - nl.y * 2 }, nl, half) // covers the seam overlap too
    placeStrip(s.bend, Ml, nl, half)
    s.sheetEdge.style.transform = `translateX(${mirror ? W - leaf.x1 : leaf.x0}px)`
    s.sheet.style.opacity = String(1 - landing)
    if (s.gutter) s.gutter.style.opacity = String(landing)

    // Shadow on the page below
    placeStrip(s.underShade, M, n, half)
    s.underShade.style.visibility = 'visible'
    s.underShade.style.opacity = String(smoothstep(0, 0.12, fold) * (1 - flattening))

    // Shadow around the free edges of the sheet
    const dir = (x, y) => ({ x: r.a * x + r.b * y, y: r.b * x + r.d * y })
    const out = dir(cornerRight ? 1 : -1, 0)
    const end = dir(0, top ? -1 : 1)
    const castOpacity = String(smoothstep(0, 0.1, fold) * (1 - flattening))
    placeStrip(s.castSide, P, out, half)
    placeStrip(s.castEnd, P, end, half)
    // Only along the sheet, not past its corner
    const Q = reflectPoint({ x: C.x, y: top ? H : 0 }, M, n)
    const E = { x: P.x - out.x * 2 * pw, y: P.y - out.y * 2 * pw }
    s.castSide.style.clipPath = this._stripClip(s, P, out, P, Q)
    s.castEnd.style.clipPath = this._stripClip(s, P, end, P, E)
    for (const el of [s.castSide, s.castEnd]) {
      el.style.visibility = 'visible'
      el.style.opacity = castOpacity
    }
  }

  /** Limit a strip placed at O (extending in dir) to the edge A-B */
  _stripClip(s, O, dir, A, B) {
    const pos = (pt) => (pt.x - O.x) * -dir.y + (pt.y - O.y) * dir.x + s.stripLen / 2
    const y0 = Math.min(pos(A), pos(B))
    const y1 = Math.max(pos(A), pos(B))
    return toClip([
      { x: 0, y: y0 },
      { x: 40, y: y0 },
      { x: 40, y: y1 },
      { x: 0, y: y1 }
    ])
  }
}
