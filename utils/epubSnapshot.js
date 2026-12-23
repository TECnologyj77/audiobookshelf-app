/**
 * Builds static, script-free copies of the epub.js views that are on screen so the page flip
 * engine can animate the "old" page while the live rendition already shows the new one.
 *
 * Copies are cached per spine section and only rebuilt when the section re-renders, the
 * theme/settings change or the layout size changes. Iframes are never re-parented (that would
 * reload them): they live permanently in `container`, which is shown/hidden as the snapshot layer.
 */

function serializeDocument(doc) {
  const root = doc.documentElement.cloneNode(true)

  // Inline every stylesheet from its CSSOM so rules added with insertRule (themes) are kept
  // and no network/blob fetch is needed before the copy can paint.
  const origSheets = Array.from(doc.querySelectorAll('style, link[rel~="stylesheet"]'))
  const cloneSheets = Array.from(root.querySelectorAll('style, link[rel~="stylesheet"]'))
  origSheets.forEach((orig, i) => {
    const target = cloneSheets[i]
    if (!target) return
    let cssText = null
    try {
      const rules = orig.sheet?.cssRules
      if (rules) cssText = Array.from(rules, (r) => r.cssText).join('\n')
    } catch (error) {
      // Cross origin stylesheet, keep the original element
      return
    }
    if (cssText === null) return
    const style = doc.createElement('style')
    if (orig.media && orig.media.mediaText) style.setAttribute('media', orig.media.mediaText)
    style.textContent = cssText
    target.replaceWith(style)
  })

  root.querySelectorAll('script, iframe, audio, video').forEach((el) => el.remove())
  return '<!DOCTYPE html>' + root.outerHTML
}

export default class EpubSnapshotter {
  /**
   * @param {Object} opts
   * @param {HTMLElement} opts.host - element the reader is rendered in (flip host)
   * @param {HTMLElement} opts.container - absolutely positioned element inside host used as snapshot layer
   * @param {() => any} opts.getRendition
   */
  constructor({ host, container, getRendition }) {
    this.host = host
    this.container = container
    this.getRendition = getRendition
    this.cache = new Map() // sectionIndex -> { iframe, ready, width, height, version }
    this.version = 0
    this.inUse = new Set() // iframes on screen in a running page turn
    this.stale = new Set() // sections to drop once that turn is over
    this.hide()
  }

  hide() {
    if (!this.container) return
    Object.assign(this.container.style, {
      position: 'absolute',
      left: '0px',
      top: '0px',
      width: '100%',
      height: '100%',
      overflow: 'hidden',
      visibility: 'hidden',
      pointerEvents: 'none',
      zIndex: '0',
      transform: '',
      clipPath: '',
      opacity: ''
    })
  }

  /** Throw away every copy (theme, font or layout changed) */
  invalidate() {
    this.version++
    this.inUse.clear()
    this.stale.clear()
    for (const entry of this.cache.values()) entry.iframe.remove()
    this.cache.clear()
  }

  invalidateSection(index) {
    const entry = this.cache.get(index)
    if (entry) {
      if (this.inUse.has(entry.iframe)) {
        // Removing it now would blank the page that is being turned
        this.stale.add(index)
        return
      }
      entry.iframe.remove()
      this.cache.delete(index)
    }
  }

  liveViews() {
    const rendition = this.getRendition()
    const views = rendition?.manager?.views
    if (!views) return []
    return (views.all ? views.all() : views._views || []).filter((v) => v && v.iframe && v.section && v.contents)
  }

  visibleViews() {
    if (!this.host) return []
    const hostRect = this.host.getBoundingClientRect()
    return this.liveViews().filter((view) => {
      const r = view.iframe.getBoundingClientRect()
      return r.right > hostRect.left + 1 && r.left < hostRect.right - 1 && r.bottom > hostRect.top + 1 && r.top < hostRect.bottom - 1
    })
  }

  /** Build copies for the rendered sections (current + preloaded neighbours) in the background */
  prepare() {
    const views = this.liveViews()
    const liveIndexes = new Set(views.map((v) => v.section.index))
    // Evict sections that are no longer rendered
    for (const [index, entry] of this.cache.entries()) {
      if (!liveIndexes.has(index) && !this.inUse.has(entry.iframe)) {
        entry.iframe.remove()
        this.cache.delete(index)
      }
    }
    // Visible first
    const visible = new Set(this.visibleViews())
    const ordered = [...visible, ...views.filter((v) => !visible.has(v))]
    for (const view of ordered) {
      const entry = this.cache.get(view.section.index)
      const w = view.iframe.offsetWidth
      const h = view.iframe.offsetHeight
      if (entry && entry.version === this.version && entry.width === w && entry.height === h) continue
      if (entry && this.inUse.has(entry.iframe)) continue
      this.build(view)
    }
  }

  build(view) {
    const index = view.section.index
    const doc = view.contents?.document
    if (!doc || !doc.documentElement || !this.container) return
    let html
    try {
      html = serializeDocument(doc)
    } catch (error) {
      console.error('[EpubSnapshotter] Failed to serialize section', index, error)
      return
    }
    const old = this.cache.get(index)
    if (old) old.iframe.remove()

    const iframe = document.createElement('iframe')
    iframe.setAttribute('sandbox', 'allow-same-origin')
    iframe.setAttribute('scrolling', 'no')
    iframe.setAttribute('aria-hidden', 'true')
    iframe.setAttribute('tabindex', '-1')
    const width = view.iframe.offsetWidth
    const height = view.iframe.offsetHeight
    Object.assign(iframe.style, {
      position: 'absolute',
      left: '0px',
      top: '0px',
      width: width + 'px',
      height: height + 'px',
      border: '0',
      overflow: 'hidden',
      visibility: 'hidden',
      pointerEvents: 'none'
    })
    const entry = { iframe, ready: false, width, height, version: this.version }
    iframe.onload = () => {
      entry.ready = true
    }
    iframe.srcdoc = html
    this.container.appendChild(iframe)
    this.cache.set(index, entry)
  }

  /**
   * Show the copies exactly where the live iframes are right now.
   * @returns {{el: HTMLElement, release: Function}|null} null when a copy is missing or stale
   */
  take() {
    if (!this.host || !this.container) return null
    const visible = this.visibleViews()
    if (!visible.length) return null
    const hostRect = this.host.getBoundingClientRect()
    const placements = []
    for (const view of visible) {
      const entry = this.cache.get(view.section.index)
      const w = view.iframe.offsetWidth
      const h = view.iframe.offsetHeight
      if (!entry || !entry.ready || entry.version !== this.version || entry.width !== w || entry.height !== h) {
        // Stale or not built yet
        this.prepare()
        return null
      }
      const r = view.iframe.getBoundingClientRect()
      placements.push({ entry, left: r.left - hostRect.left, top: r.top - hostRect.top })
    }
    const shown = new Set()
    placements.forEach(({ entry, left, top }) => {
      entry.iframe.style.left = left + 'px'
      entry.iframe.style.top = top + 'px'
      entry.iframe.style.visibility = 'visible'
      shown.add(entry.iframe)
      this.inUse.add(entry.iframe)
    })
    this.container.style.visibility = 'visible'
    return {
      el: this.container,
      release: () => {
        shown.forEach((iframe) => {
          iframe.style.visibility = 'hidden'
          this.inUse.delete(iframe)
        })
        this.hide()
        const stale = [...this.stale]
        this.stale.clear()
        stale.forEach((index) => this.invalidateSection(index))
      }
    }
  }

  destroy() {
    this.invalidate()
    this.host = null
    this.container = null
  }
}
