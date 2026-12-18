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
 * The curl is a 2D paper "peel": the page corner is pulled to a point P, the fold line is
 * the perpendicular bisector of corner -> P, and the folded flap is the page reflected across
 * the fold line. This is cheap (clip-path + one matrix) and follows the finger exactly.
 * In two-page (spread) layouts the leaf turns around the spine like a real book.
 */

const DURATIONS = {
  curl: 520,
  slide: 300,
  fade: 240
}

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

function polygonsToPath(polys, evenOdd = false) {
  let d = ''
  for (const poly of polys) {
    if (!poly || poly.length < 3) continue
    d += 'M' + poly.map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' L') + ' Z '
  }
  // An empty path hides everything
  if (!d) return 'path("M0 0 Z")'
  return evenOdd ? `path(evenodd, '${d.trim()}')` : `path('${d.trim()}')`
}

function clipToRect(poly, w, h) {
  let out = poly
  out = clipPolygon(out, { x: 0, y: 0 }, { x: 1, y: 0 }, 1)
  out = clipPolygon(out, { x: w, y: 0 }, { x: 1, y: 0 }, -1)
  out = clipPolygon(out, { x: 0, y: 0 }, { x: 0, y: 1 }, 1)
  out = clipPolygon(out, { x: 0, y: h }, { x: 0, y: 1 }, -1)
  return out
}

function reflectPoint(p, M, n) {
  const d = 2 * ((p.x - M.x) * n.x + (p.y - M.y) * n.y)
  return { x: p.x - d * n.x, y: p.y - d * n.y }
}

/** Position (0..1) of point X along a CSS linear-gradient drawn in direction dir over a w x h box */
function gradientStop(X, dir, w, h) {
  const len = Math.abs(w * dir.x) + Math.abs(h * dir.y)
  if (!len) return 0.5
  return ((X.x - w / 2) * dir.x + (X.y - h / 2) * dir.y) / len + 0.5
}

/** CSS gradient angle for a direction vector (CSS: 0deg points up, 90deg points right) */
function gradientAngle(dir) {
  return (Math.atan2(dir.x, -dir.y) * 180) / Math.PI
}

function pct(v) {
  return (v * 100).toFixed(3) + '%'
}

export default class PageFlipper {
  /**
   * @param {Object} opts
   * @param {HTMLElement} opts.host - positioned element (relative/absolute) that contains the live element
   * @param {() => HTMLElement} opts.getLive - returns the live content element
   * @param {() => ({el: HTMLElement, release?: Function}|null)} opts.getSnapshot - static copy of the current page
   */
  constructor({ host, getLive, getSnapshot }) {
    this.host = host
    this.getLive = getLive
    this.getSnapshot = getSnapshot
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
        await Promise.race([navigate(), new Promise((r) => setTimeout(r, 1500))])
        this._render(session, 0)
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
    session.start = { x: point.x, y: point.y }
    session.lastPoints = [{ x: point.x, t: performance.now() }]
    session.dragProgress = 0
    session.navigatePromise = Promise.resolve()
      .then(navigate)
      .catch((error) => console.error('[PageFlipper] navigate failed', error))
    // Curl grabs the bottom or top corner depending on where the finger is
    session.cornerTop = mode === 'curl' && point.y - session.rect.top < session.h * 0.33
    this._render(session, 0)
    return true
  }

  updateDrag(point) {
    const s = this.active
    if (!s || !s.dragging) return
    const now = performance.now()
    s.lastPoints.push({ x: point.x, t: now })
    if (s.lastPoints.length > 6) s.lastPoints.shift()

    const dx = point.x - s.start.x
    const forwardSign = (s.direction === 'next') !== this.rtl ? -1 : 1
    // Distance needed for a full turn. Finger travelling ~85% of the page width completes it.
    const full = (s.spread ? s.w / 2 : s.w) * 0.85
    s.dragProgress = clamp((dx * forwardSign) / full, 0, 1)
    s.dragY = point.y - s.start.y
    this._render(s, s.dragProgress)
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
      velocity = (b.x - a.x) / Math.max(1, b.t - a.t) // px per ms
    }
    const forwardSign = (s.direction === 'next') !== this.rtl ? -1 : 1
    const flick = velocity * forwardSign
    const commit = flick > 0.3 || (s.dragProgress > 0.3 && flick > -0.2)
    const from = s.dragProgress
    const mode = s.mode
    const base = DURATIONS[mode] || 300
    try {
      await s.navigatePromise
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
      rect,
      w: rect.width,
      h: rect.height,
      spread: this.spread,
      layers: [],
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
    if (!live.style.position || live.style.position === 'static') live.style.position = 'relative'

    // Snapshots that already live inside the host (epub iframe copies) must not be re-parented:
    // moving an iframe in the DOM reloads it. Use them in place as the snapshot layer.
    let snapWrap
    if (snapshot.el.parentNode === host) {
      snapWrap = snapshot.el
      session.snapStyleBackup = snapWrap.style.cssText
      Object.assign(snapWrap.style, {
        position: 'absolute',
        left: '0px',
        top: '0px',
        width: session.w + 'px',
        height: session.h + 'px',
        overflow: 'hidden',
        pointerEvents: 'none',
        zIndex: String(session.frontIsLive ? 1 : 30),
        willChange: 'transform, clip-path'
      })
    } else {
      snapWrap = layer(session.frontIsLive ? 1 : 30)
      snapWrap.style.overflow = 'hidden'
      snapWrap.appendChild(snapshot.el)
    }
    snapWrap.style.background = this.paper
    session.snapWrap = snapWrap
    live.style.zIndex = session.frontIsLive ? '20' : '2'

    if (mode === 'curl') {
      session.underShade = layer(session.frontIsLive ? 5 : 25)
      session.frontShade = layer(session.frontIsLive ? 21 : 31)
      session.flap = layer(40, 'transform-origin:0 0;')
      session.flap.style.background = this.paper
    } else if (mode === 'slide') {
      session.edgeShade = layer(35)
    }

    this.active = session
    return session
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
    if (session.snapStyleBackup !== undefined && session.snapWrap) {
      session.snapWrap.style.cssText = session.snapStyleBackup
    }
    try {
      session.snapshot?.release?.()
    } catch (error) {
      console.error('[PageFlipper] release snapshot failed', error)
    }
    if (this.active === session) this.active = null
  }

  _animate(session, from, to, duration, easing) {
    return new Promise((resolve) => {
      if (duration <= 0 || from === to) {
        this._render(session, to)
        return resolve()
      }
      const start = performance.now()
      const step = (now) => {
        if (session.tornDown) return resolve()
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
    const half = W / 2

    // Page geometry: which rectangle is the moving leaf and which corner is pulled
    let leaf, cornerRight, staticRect, fold
    if (s.spread) {
      if (s.isNext) {
        leaf = { x0: half, y0: 0, x1: W, y1: H }
        staticRect = { x0: 0, y0: 0, x1: half, y1: H }
        cornerRight = true
      } else {
        leaf = { x0: 0, y0: 0, x1: half, y1: H }
        staticRect = { x0: half, y0: 0, x1: W, y1: H }
        cornerRight = false
      }
      fold = p
    } else {
      leaf = { x0: 0, y0: 0, x1: W, y1: H }
      staticRect = null
      cornerRight = true
      // Backward single page: the previous page unfolds back in (reverse of a forward turn)
      fold = s.isNext ? p : 1 - p
    }

    const pw = leaf.x1 - leaf.x0
    const top = !!s.cornerTop
    const cy = top ? 0 : H
    const C = { x: cornerRight ? leaf.x1 : leaf.x0, y: cy }
    // Corner lifts towards the middle of the page while turning, plus follows vertical finger motion
    const lift = H * 0.14 * Math.sin(Math.PI * clamp(fold, 0, 1))
    const dragY = clamp(s.dragY || 0, -H * 0.25, H * 0.25) * 0.5 * (1 - fold)
    let Px = cornerRight ? C.x - 2 * pw * fold : C.x + 2 * pw * fold
    let Py = (top ? cy + lift : cy - lift) + dragY

    const dx = C.x - Px
    const dy = C.y - Py
    const dist = Math.hypot(dx, dy)

    if (fold <= 0.0005 || dist < 0.5) {
      // Flat page, nothing folded
      this._applyFront(s, null)
      s.flap.style.opacity = '0'
      s.underShade.style.opacity = '0'
      s.frontShade.style.opacity = '0'
      return
    }

    const n = { x: dx / dist, y: dy / dist } // points towards the corner (folded side)
    const M = { x: (C.x + Px) / 2, y: (C.y + Py) / 2 }

    const leafPts = rectPoints(leaf)
    const frontPoly = clipPolygon(leafPts, M, n, -1) // stays on the page
    const foldedPoly = clipPolygon(leafPts, M, n, 1) // lifted part of the page

    if (staticRect) {
      // Spread: front = static half + unfolded part of the leaf, minus the area under the flap.
      // Under the flap the live (new) spread shows, so when the flap turns translucent while it
      // lands, the new left/right page appears exactly where the back of the leaf comes to rest.
      const flapArea = clipToRect(
        foldedPoly.map((pt) => reflectPoint(pt, M, n)),
        W,
        H
      )
      this._applyFront(s, [rectPoints(staticRect), frontPoly, flapArea], true)
    } else {
      this._applyFront(s, [frontPoly])
    }

    // Spread: the back of the leaf becomes the new page as it lands
    const endFade = s.spread ? clamp((fold - 0.5) / 0.5, 0, 1) : 0

    // Flap: the back of the page, reflected across the fold line
    const md = M.x * n.x + M.y * n.y
    const a = 1 - 2 * n.x * n.x
    const b = -2 * n.x * n.y
    const d = 1 - 2 * n.y * n.y
    const e = 2 * md * n.x
    const f = 2 * md * n.y
    const flap = s.flap
    flap.style.transform = `matrix(${a},${b},${b},${d},${e},${f})`
    flap.style.clipPath = polygonsToPath([foldedPoly])
    flap.style.opacity = String(1 - Math.pow(endFade, 1.4) * 0.98)

    // Paper back shading: crease shadow at the fold, a soft highlight, then a gentle falloff
    const sFold = gradientStop(M, n, W, H)
    const angle = gradientAngle(n)
    const crease = this.isDarkPaper ? 0.55 : 0.28
    const highlight = this.isDarkPaper ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.35)'
    flap.style.backgroundImage = `linear-gradient(${angle}deg, rgba(0,0,0,${crease}) ${pct(sFold)}, rgba(0,0,0,0.06) ${pct(sFold + 0.03)}, ${highlight} ${pct(sFold + 0.12)}, rgba(0,0,0,0.12) ${pct(sFold + 0.45)})`

    // Shadow the flap casts on the revealed page
    const under = s.underShade
    const shadowStrength = (this.isDarkPaper ? 0.65 : 0.35) * Math.min(1, fold * 4)
    under.style.opacity = '1'
    under.style.clipPath = polygonsToPath([foldedPoly])
    under.style.backgroundImage = `linear-gradient(${angle}deg, rgba(0,0,0,${shadowStrength}) ${pct(sFold)}, rgba(0,0,0,0) ${pct(sFold + 0.1 + 0.1 * fold)})`

    // The page bends up near the fold: darken the front side close to the crease
    const front = s.frontShade
    front.style.opacity = String(1 - endFade)
    front.style.clipPath = polygonsToPath([frontPoly])
    const inv = { x: -n.x, y: -n.y }
    const sFoldInv = gradientStop(M, inv, W, H)
    front.style.backgroundImage = `linear-gradient(${gradientAngle(inv)}deg, rgba(0,0,0,${this.isDarkPaper ? 0.35 : 0.16}) ${pct(sFoldInv)}, rgba(0,0,0,0) ${pct(sFoldInv + 0.08)})`
  }

  _applyFront(s, polys, evenOdd = false) {
    const target = s.frontIsLive ? s.live : s.snapWrap
    if (!polys) {
      target.style.clipPath = ''
      return
    }
    target.style.clipPath = polygonsToPath(polys, evenOdd)
  }
}
