<template>
  <div class="epub-reader absolute inset-0 flex flex-col overflow-hidden" :style="{ backgroundColor: palette.bg, color: palette.fg }">
    <!-- running header -->
    <div class="epub-reader-header flex-none flex items-center justify-center px-6 overflow-hidden" :class="isScrolled ? 'h-3' : 'h-7'">
      <p v-if="!isScrolled" class="text-xs truncate opacity-50 tracking-wide">{{ chapterLabel || title }}</p>
    </div>

    <!-- pages -->
    <div ref="frame" class="epub-frame flex-grow relative overflow-hidden isolate">
      <div id="viewer" ref="viewer" class="absolute top-0 left-0" :style="{ width: frameWidth + 'px', height: frameHeight + 'px', backgroundColor: palette.bg }"></div>
      <div ref="snapshots" />
      <div ref="backSnapshots" />
      <div v-if="isSpread && !isScrolled" ref="spine" class="epub-spine pointer-events-none absolute top-0 bottom-0 z-[33]" :class="isDarkPalette ? 'epub-spine-dark' : ''" />
      <div v-if="!bookReady" class="absolute inset-0 flex items-center justify-center z-20">
        <ui-loading-indicator />
      </div>
    </div>

    <!-- footer -->
    <div class="epub-reader-footer flex-none h-7 px-5 flex items-center text-xs" :style="{ color: palette.muted }">
      <p class="truncate">{{ footerLeftText }}</p>
      <div class="flex-grow" />
      <p v-if="progressPercent !== null" class="pl-2 tabular-nums">{{ progressPercent }}%</p>
    </div>
  </div>
</template>

<script>
import ePub from 'epubjs'
import PageFlipper from '@/utils/pageFlip'
import EpubSnapshotter from '@/utils/epubSnapshot'

export const READER_PALETTES = {
  light: { bg: '#ffffff', fg: '#1a1a1a', muted: '#6b6b6b', dark: false },
  sepia: { bg: '#f4ecd8', fg: '#5b4636', muted: '#8a7560', dark: false },
  dark: { bg: '#232323', fg: '#e6e6e6', muted: '#9a9a9a', dark: true },
  black: { bg: '#000000', fg: '#d9d9d9', muted: '#8a8a8a', dark: true }
}

const MARGIN_FACTORS = { narrow: 0.05, normal: 0.09, wide: 0.15 }

export default {
  props: {
    url: String,
    libraryItem: {
      type: Object,
      default: () => {}
    },
    isLocal: Boolean,
    keepProgress: Boolean
  },
  data() {
    return {
      /** @type {ePub.Book} */
      book: null,
      /** @type {ePub.Rendition} */
      rendition: null,
      bookReady: false,
      locationsReady: false,
      totalLocations: 0,
      currentLocationCfi: null,
      inittingDisplay: true,
      frameWidth: 0,
      frameHeight: 0,
      resizeObserver: null,
      resizeTimeout: null,
      saveProgressTimeout: null,
      prepareTimeout: null,
      isSpread: false,
      isRtl: false,
      atStart: false,
      atEnd: false,
      startPercentage: null,
      endPercentage: null,
      spineIndex: null,
      pagesLeftInChapter: null,
      tocFlat: [],
      chapterPercentages: [],
      ereaderSettings: {
        theme: 'dark',
        font: 'serif',
        fontScale: 100,
        lineSpacing: 115,
        textStroke: 0,
        spread: 'auto',
        margins: 'normal',
        textAlign: 'publisher',
        pageTurn: 'curl'
      }
    }
  },
  computed: {
    /** @returns {string} */
    libraryItemId() {
      return this.libraryItem?.id
    },
    title() {
      return this.libraryItem?.media?.metadata?.title || ''
    },
    localLibraryItem() {
      if (this.isLocal) return this.libraryItem
      return this.libraryItem.localLibraryItem || null
    },
    localLibraryItemId() {
      return this.localLibraryItem?.id
    },
    serverLibraryItemId() {
      if (!this.isLocal) return this.libraryItem.id
      // Check if local library item is connected to the current server
      if (!this.libraryItem.serverAddress || !this.libraryItem.libraryItemId) return null
      if (this.$store.getters['user/getServerAddress'] === this.libraryItem.serverAddress) {
        return this.libraryItem.libraryItemId
      }
      return null
    },
    /** @returns {Array<ePub.NavItem>} */
    chapters() {
      return this.book?.navigation?.toc || []
    },
    userItemProgress() {
      if (this.isLocal) return this.localItemProgress
      return this.serverItemProgress
    },
    localItemProgress() {
      return this.$store.getters['globals/getLocalMediaProgressById'](this.localLibraryItemId)
    },
    serverItemProgress() {
      return this.$store.getters['user/getUserMediaProgress'](this.serverLibraryItemId)
    },
    localStorageLocationsKey() {
      return `ebookLocations-${this.libraryItemId}`
    },
    savedEbookLocation() {
      if (!this.keepProgress) return null
      if (!this.userItemProgress?.ebookLocation) return null
      // Validate ebookLocation is an epubcfi
      if (!String(this.userItemProgress.ebookLocation).startsWith('epubcfi')) return null
      return this.userItemProgress.ebookLocation
    },
    palette() {
      return READER_PALETTES[this.ereaderSettings.theme] || READER_PALETTES.dark
    },
    isDarkPalette() {
      return this.palette.dark
    },
    isScrolled() {
      return this.ereaderSettings.pageTurn === 'scroll'
    },
    chapterLabel() {
      if (this.spineIndex === null) return ''
      return this.chapterForSpine(this.spineIndex)?.label || ''
    },
    progressPercent() {
      const p = this.endPercentage !== null ? this.endPercentage : this.userItemProgress?.ebookProgress
      if (p === null || p === undefined || isNaN(p)) return null
      return Math.round(p * 100)
    },
    footerLeftText() {
      if (this.isScrolled) return this.chapterLabel
      if (this.pagesLeftInChapter === null) return ''
      if (this.pagesLeftInChapter === 0) return this.$strings.LabelLastPageInChapter
      if (this.pagesLeftInChapter === 1) return this.$strings.LabelOnePageLeftInChapter
      return this.$getString('LabelPagesLeftInChapter', [this.pagesLeftInChapter])
    },
    themeRules() {
      const { fg, bg } = this.palette
      const s = this.ereaderSettings
      const rules = {
        '*': {
          color: `${fg}!important`,
          'background-color': `${bg}!important`,
          'line-height': s.lineSpacing + '%!important',
          '-webkit-text-stroke': s.textStroke / 100 + 'px ' + fg + '!important'
        },
        a: {
          color: `${fg}!important`,
          'text-decoration-color': `${this.palette.muted}!important`
        },
        '::selection': {
          'background-color': 'rgba(255, 200, 0, 0.35)!important'
        },
        img: {
          'background-color': 'transparent!important'
        }
      }
      if (!this.isScrolled) {
        // The reader handles every swipe, native panning would cancel the drag
        rules['html, body'] = { 'touch-action': 'pinch-zoom!important' }
      }
      if (s.font && s.font !== 'publisher') {
        rules['html, body, p, div, span, li, a, blockquote, td, th, h1, h2, h3, h4, h5, h6, em, i, b, strong, cite, small, sup, sub'] = {
          'font-family': `${s.font}!important`
        }
      }
      if (s.textAlign === 'justify') {
        rules['p, li, blockquote'] = { 'text-align': 'justify!important', hyphens: 'auto!important', '-webkit-hyphens': 'auto!important' }
      } else if (s.textAlign === 'left') {
        rules['p, li, blockquote'] = { 'text-align': 'left!important', hyphens: 'manual!important', '-webkit-hyphens': 'manual!important' }
      }
      return rules
    },
    hasPrev() {
      return !this.atStart
    },
    hasNext() {
      return !this.atEnd
    }
  },
  methods: {
    //
    // Public API used by Reader.vue
    //
    updateSettings(settings) {
      const prev = { ...this.ereaderSettings }
      this.ereaderSettings = { ...this.ereaderSettings, ...settings }
      const s = this.ereaderSettings
      this.flipper?.setMode(s.pageTurn === 'scroll' ? 'none' : s.pageTurn)
      this.flipper?.setTheme({ paper: this.palette.bg, dark: this.palette.dark })
      if (!this.rendition) return

      if ((prev.pageTurn === 'scroll') !== (s.pageTurn === 'scroll')) {
        this.rebuildRendition()
        return
      }

      this.applyTheme()
      this.rendition.themes.fontSize(`${s.fontScale || 100}%`)
      this.applyLayoutSettings()
      this.invalidateSnapshots()
      this.schedulePrepare(400)
    },
    goToChapter(href) {
      return this.jumpTo(href)
    },
    goToPercentage(percentage) {
      if (!this.book?.locations?.length()) return
      const cfi = this.book.locations.cfiFromPercentage(Math.min(1, Math.max(0, percentage)))
      if (cfi) return this.jumpTo(cfi)
    },
    goToCfi(cfi) {
      return this.jumpTo(cfi)
    },
    jumpTo(target) {
      if (!this.rendition) return
      if (!this.flipper || this.isScrolled) return this.rendition.display(target)
      return this.flipper.turn('next', () => this.rendition.display(target), 'fade')
    },
    prev() {
      if (!this.rendition || !this.hasPrev) return
      if (this.isScrolled || !this.flipper) return this.rendition.prev()
      return this.flipper.turn('prev', () => this.rendition.prev())
    },
    next() {
      if (!this.rendition || !this.hasNext) return
      if (this.isScrolled || !this.flipper) return this.rendition.next()
      return this.flipper.turn('next', () => this.rendition.next())
    },
    canDrag() {
      return !!this.rendition && !this.isScrolled && this.bookReady && !this.flipper?.busy
    },
    beginDrag(direction, point) {
      if (!this.canDrag()) return false
      if (direction === 'next' && !this.hasNext) return false
      if (direction === 'prev' && !this.hasPrev) return false
      return this.flipper.beginDrag(direction, point, {
        navigate: () => (direction === 'next' ? this.rendition.next() : this.rendition.prev()),
        revert: () => (direction === 'next' ? this.rendition.prev() : this.rendition.next())
      })
    },
    updateDrag(point) {
      this.flipper?.updateDrag(point)
    },
    endDrag() {
      return this.flipper?.endDrag()
    },
    /** Current position for read-along sync */
    getPosition() {
      return {
        startPercentage: this.startPercentage,
        endPercentage: this.endPercentage,
        cfi: this.currentLocationCfi,
        spineIndex: this.spineIndex
      }
    },
    /** Table of contents entries with their position in the book (needs locations) */
    getChapterPositions() {
      return this.chapterPercentages
    },
    async search(query) {
      if (!this.book || !query || query.trim().length < 2) return []
      const q = query.trim()
      const results = []
      for (const item of this.book.spine.spineItems) {
        if (item.linear === false) continue
        try {
          await item.load(this.book.load.bind(this.book))
          const found = item.find(q) || []
          found.forEach((r) => {
            results.push({ cfi: r.cfi, excerpt: r.excerpt, chapter: this.chapterForSpine(item.index)?.label || '' })
          })
        } catch (error) {
          console.error('[EpubReader] search failed for section', item.href, error)
        } finally {
          item.unload()
        }
        if (results.length >= 200) break
      }
      return results
    },

    //
    // Progress
    //
    /**
     * @param {object} payload
     * @param {string} payload.ebookLocation - CFI of the current location
     * @param {string} payload.ebookProgress - eBook Progress Percentage
     */
    async updateProgress(payload) {
      if (!this.keepProgress) return

      // Update local item
      if (this.localLibraryItemId) {
        const localPayload = {
          localLibraryItemId: this.localLibraryItemId,
          ...payload
        }
        const localResponse = await this.$db.updateLocalEbookProgress(localPayload)
        if (localResponse.localMediaProgress) {
          this.$store.commit('globals/updateLocalMediaProgress', localResponse.localMediaProgress)
        }
      }

      // Update server item
      if (this.serverLibraryItemId) {
        this.$nativeHttp.patch(`/api/me/progress/${this.serverLibraryItemId}`, payload).catch((error) => {
          console.error('EpubReader.updateProgress failed:', error)
        })
      }
    },
    scheduleProgressSave(payload) {
      clearTimeout(this.saveProgressTimeout)
      this.saveProgressTimeout = setTimeout(() => {
        this.saveProgressTimeout = null
        this.updateProgress(payload)
      }, 800)
    },

    //
    // Locations cache (localStorage)
    //
    getAllEbookLocationData() {
      const locations = []
      let totalSize = 0 // Total in bytes

      for (const key in localStorage) {
        if (!localStorage.hasOwnProperty(key) || !key.startsWith('ebookLocations-')) {
          continue
        }

        try {
          const ebookLocations = JSON.parse(localStorage[key])
          if (!ebookLocations.locations) throw new Error('Invalid locations object')

          ebookLocations.key = key
          ebookLocations.size = (localStorage[key].length + key.length) * 2
          locations.push(ebookLocations)
          totalSize += ebookLocations.size
        } catch (error) {
          console.error('Failed to parse ebook locations', key, error)
          localStorage.removeItem(key)
        }
      }

      // Sort by oldest lastAccessed first
      locations.sort((a, b) => a.lastAccessed - b.lastAccessed)

      return {
        locations,
        totalSize
      }
    },
    /** @param {string} locationString */
    checkSaveLocations(locationString) {
      const maxSizeInBytes = 3000000 // Allow epub locations to take up to 3MB of space
      const newLocationsSize = JSON.stringify({ lastAccessed: Date.now(), locations: locationString }).length * 2

      // Too large overall
      if (newLocationsSize > maxSizeInBytes) {
        console.error('Epub locations are too large to store. Size =', newLocationsSize)
        return
      }

      const ebookLocationsData = this.getAllEbookLocationData()

      let availableSpace = maxSizeInBytes - ebookLocationsData.totalSize

      // Remove epub locations until there is room for locations
      while (availableSpace < newLocationsSize && ebookLocationsData.locations.length) {
        const oldestLocation = ebookLocationsData.locations.shift()
        console.log(`Removing cached locations for epub "${oldestLocation.key}" taking up ${oldestLocation.size} bytes`)
        availableSpace += oldestLocation.size
        localStorage.removeItem(oldestLocation.key)
      }

      console.log(`Cacheing epub locations with key "${this.localStorageLocationsKey}" taking up ${newLocationsSize} bytes`)
      this.saveLocations(locationString)
    },
    /** @param {string} locationString */
    saveLocations(locationString) {
      try {
        localStorage.setItem(
          this.localStorageLocationsKey,
          JSON.stringify({
            lastAccessed: Date.now(),
            locations: locationString
          })
        )
      } catch (error) {
        console.error('Failed to save epub locations', error)
      }
    },
    loadLocations() {
      const locationsObjString = localStorage.getItem(this.localStorageLocationsKey)
      if (!locationsObjString) return null

      let locationsObject = null
      try {
        locationsObject = JSON.parse(locationsObjString)
      } catch (error) {
        locationsObject = null
      }

      // Remove invalid location objects
      if (!locationsObject?.locations) {
        console.error('Invalid epub locations stored', this.localStorageLocationsKey)
        localStorage.removeItem(this.localStorageLocationsKey)
        return null
      }

      // Update lastAccessed
      this.saveLocations(locationsObject.locations)

      return locationsObject.locations
    },
    async onLocationsReady() {
      this.totalLocations = this.book.locations.length()
      this.locationsReady = true
      this.computeChapterPercentages()
      const current = this.safeCurrentLocation()
      if (current?.start) this.reportLocation(current, false)
      this.$emit('locations-ready')
      await this.refineChapterPercentages()
    },

    //
    // Table of contents helpers
    //
    findSpineIndex(href) {
      if (!this.book || !href) return null
      const clean = String(href).split('#')[0]
      const byGet = this.book.spine.get(clean)
      if (byGet) return byGet.index
      const decoded = decodeURIComponent(clean)
      const match = this.book.spine.spineItems.find((s) => s.href === clean || s.href === decoded || s.href.endsWith('/' + decoded) || decoded.endsWith('/' + s.href))
      return match ? match.index : null
    },
    buildTocFlat() {
      const flat = []
      const walk = (items, depth) => {
        ;(items || []).forEach((item) => {
          flat.push({ id: item.id, label: (item.label || '').trim(), href: item.href, depth, spineIndex: this.findSpineIndex(item.href) })
          if (item.subitems?.length) walk(item.subitems, depth + 1)
        })
      }
      walk(this.book.navigation?.toc, 0)
      this.tocFlat = flat
    },
    chapterForSpine(index) {
      let best = null
      for (const entry of this.tocFlat) {
        if (entry.spineIndex === null || entry.spineIndex > index) continue
        if (!best || entry.spineIndex >= best.spineIndex) best = entry
      }
      return best
    },
    computeChapterPercentages() {
      const locations = this.book?.locations?._locations || []
      if (!locations.length) return
      const total = Math.max(1, locations.length - 1)
      const sectionStart = new Map()
      for (let i = 0; i < locations.length; i++) {
        let spinePos
        try {
          spinePos = new ePub.CFI(locations[i]).spinePos
        } catch (error) {
          continue
        }
        if (!sectionStart.has(spinePos)) sectionStart.set(spinePos, i / total)
      }
      const indexes = [...sectionStart.keys()].sort((a, b) => a - b)
      const percentageForSpine = (spineIndex) => {
        if (sectionStart.has(spineIndex)) return sectionStart.get(spineIndex)
        const after = indexes.find((i) => i > spineIndex)
        return after !== undefined ? sectionStart.get(after) : 1
      }
      this.chapterPercentages = this.tocFlat.filter((e) => e.spineIndex !== null).map((e) => ({ label: e.label, href: e.href, depth: e.depth, spineIndex: e.spineIndex, percentage: percentageForSpine(e.spineIndex) }))
    },
    /** TOC entries pointing into the middle of a section (#fragment) get their exact position */
    async refineChapterPercentages() {
      const entries = this.chapterPercentages
      const shared = new Map()
      entries.forEach((e) => shared.set(e.spineIndex, (shared.get(e.spineIndex) || 0) + 1))
      const toRefine = entries.filter((e) => shared.get(e.spineIndex) > 1 && String(e.href).includes('#')).slice(0, 400)
      if (!toRefine.length) return
      const bySection = new Map()
      toRefine.forEach((e) => {
        if (!bySection.has(e.spineIndex)) bySection.set(e.spineIndex, [])
        bySection.get(e.spineIndex).push(e)
      })
      for (const [spineIndex, list] of bySection.entries()) {
        const section = this.book?.spine?.get(spineIndex)
        if (!section) continue
        try {
          await section.load(this.book.load.bind(this.book))
          list.forEach((entry) => {
            const id = decodeURIComponent(String(entry.href).split('#')[1] || '')
            const el = id && section.document.getElementById(id)
            if (!el) return
            const cfi = section.cfiFromElement(el)
            const p = this.book.locations.percentageFromCfi(cfi)
            if (p !== null && !isNaN(p)) entry.percentage = p
          })
        } catch (error) {
          console.warn('[EpubReader] Failed to refine chapter positions', error)
        } finally {
          section.unload()
        }
        if (!this.book) return
      }
      this.chapterPercentages = [...entries].sort((a, b) => a.percentage - b.percentage)
      this.$emit('locations-ready')
    },

    //
    // Rendition
    //
    relocated(location) {
      if (this.inittingDisplay) return
      this.reportLocation(location, true)
    },
    reportLocation(location, save) {
      if (!location?.start) return
      this.atStart = !!location.atStart
      this.atEnd = !!location.atEnd
      this.spineIndex = location.start.index
      const endDisplayed = location.end?.displayed
      if (endDisplayed && endDisplayed.total) {
        this.pagesLeftInChapter = Math.max(0, endDisplayed.total - endDisplayed.page)
      }
      if (this.locationsReady) {
        this.startPercentage = location.start.percentage ?? null
        this.endPercentage = location.end?.percentage ?? null
      }
      this.updateSpread()

      this.$emit('relocated', {
        startPercentage: this.startPercentage,
        endPercentage: this.endPercentage,
        chapter: this.chapterLabel,
        atStart: this.atStart,
        atEnd: this.atEnd
      })

      this.schedulePrepare(150)

      if (!save || this.currentLocationCfi === location.start.cfi) return
      this.currentLocationCfi = location.start.cfi
      const payload = { ebookLocation: location.start.cfi }
      if (location.end?.percentage) payload.ebookProgress = location.end.percentage
      this.scheduleProgressSave(payload)
    },
    schedulePrepare(delay) {
      clearTimeout(this.prepareTimeout)
      this.prepareTimeout = setTimeout(() => {
        if (this.isScrolled || !this.snapshotters) return
        // Never build copies while a page is moving
        if (this.flipper?.busy) return this.schedulePrepare(200)
        const [front, back] = this.snapshotters
        front.prepare()
        clearTimeout(this.prepareBackTimeout)
        this.prepareBackTimeout = setTimeout(() => {
          if (this.flipper?.busy) return this.schedulePrepare(200)
          if (this.ereaderSettings.pageTurn === 'curl') back.prepare()
        }, 60)
      }, delay)
    },
    invalidateSnapshots() {
      this.snapshotters?.forEach((snap) => snap.invalidate())
    },
    updateSpread() {
      const divisor = this.rendition?.manager?.layout?.divisor
      const spread = divisor === 2
      if (spread !== this.isSpread) this.isSpread = spread
      this.flipper?.setSpread(spread)
    },
    computeGap(width) {
      const s = this.ereaderSettings
      const twoPages = s.spread === 'both' || (s.spread === 'auto' && width >= 800)
      const pageWidth = twoPages ? width / 2 : width
      const factor = MARGIN_FACTORS[s.margins] || MARGIN_FACTORS.normal
      const gap = Math.round((pageWidth * factor * 2) / 2) * 2
      return Math.max(16, gap)
    },
    applyLayoutSettings() {
      if (!this.rendition) return
      const s = this.ereaderSettings
      if (this.rendition.manager?.settings) {
        this.rendition.manager.settings.gap = this.computeGap(this.frameWidth)
      }
      if (s.spread === 'both') this.rendition.spread('both', 0)
      else if (s.spread === 'none') this.rendition.spread('none')
      else this.rendition.spread('auto', 800)
      this.refreshUI(true)
    },
    applyTheme() {
      if (!this.rendition) return
      this.rendition.getContents().forEach((c) => {
        c.addStylesheetRules(this.themeRules)
      })
    },
    registerContentHook(contents) {
      const doc = contents.document
      const frameEl = contents.window?.frameElement
      if (!doc || !frameEl) return
      let mouseDown = false
      const emit = (type, e, point) => {
        const r = frameEl.getBoundingClientRect()
        const target = e.target
        this.$emit('gesture', {
          type,
          x: point.clientX + r.left,
          y: point.clientY + r.top,
          id: point.identifier !== undefined ? point.identifier : 'mouse',
          onLink: !!(target && target.closest && target.closest('a[href]')),
          hasSelection: !!doc.getSelection()?.toString()
        })
      }
      doc.addEventListener('touchstart', (e) => e.touches[0] && emit('start', e, e.touches[0]), { passive: true })
      doc.addEventListener('touchmove', (e) => e.touches[0] && emit('move', e, e.touches[0]), { passive: true })
      doc.addEventListener('touchend', (e) => e.changedTouches[0] && emit('end', e, e.changedTouches[0]), { passive: true })
      doc.addEventListener('touchcancel', (e) => e.changedTouches[0] && emit('cancel', e, e.changedTouches[0]), { passive: true })
      // Mouse support (desktop / Chromebook / testing)
      doc.addEventListener('mousedown', (e) => {
        if ('ontouchstart' in window && e.sourceCapabilities?.firesTouchEvents) return
        mouseDown = true
        emit('start', e, e)
      })
      doc.addEventListener('mousemove', (e) => mouseDown && emit('move', e, e))
      doc.addEventListener('mouseup', (e) => {
        if (!mouseDown) return
        mouseDown = false
        emit('end', e, e)
      })
      doc.addEventListener('keydown', (e) => this.$emit('key', e))
    },
    createRendition(displayTarget) {
      const flow = this.isScrolled ? 'scrolled' : 'paginated'
      const width = this.frameWidth || window.innerWidth
      const height = this.frameHeight || window.innerHeight - 120

      /** @type {ePub.Rendition} */
      this.rendition = this.book.renderTo('viewer', {
        width,
        height,
        snap: false,
        manager: 'continuous',
        flow,
        gap: this.computeGap(width),
        spread: this.ereaderSettings.spread === 'none' ? 'none' : 'auto',
        minSpreadWidth: this.ereaderSettings.spread === 'both' ? 0 : 800,
        allowScriptedContent: false
      })

      this.rendition.hooks.content.register(this.registerContentHook)

      this.rendition.on('rendered', (section) => {
        this.applyTheme()
        if (section) this.snapshotters?.forEach((snap) => snap.invalidateSection(section.index))
        this.schedulePrepare(250)
      })
      this.rendition.on('relocated', this.relocated)
      this.rendition.on('displayError', (err) => {
        console.log('[EpubReader] Display error', err)
      })

      this.applyTheme()
      this.rendition.themes.fontSize(`${this.ereaderSettings.fontScale || 100}%`)

      this.inittingDisplay = true
      this.currentLocationCfi = displayTarget
      // TODO: To get the correct page need to render twice. On book ready and after first display. Figure out why
      return this.rendition.display(displayTarget).then(() => {
        return this.rendition.display(displayTarget).then(() => {
          this.inittingDisplay = false
          this.bookReady = true
          this.applyLayoutSettings()
          const current = this.safeCurrentLocation()
          if (current?.start) this.reportLocation(current, false)
        })
      })
    },
    safeCurrentLocation() {
      // epub.js throws once its view manager has been torn down
      try {
        return this.rendition?.manager ? this.rendition.currentLocation() : null
      } catch (error) {
        return null
      }
    },
    rebuildRendition() {
      const cfi = this.currentLocationCfi || this.safeCurrentLocation()?.start?.cfi
      this.flipper?.cancelAll()
      this.invalidateSnapshots()
      this.rendition?.destroy()
      this.rendition = null
      if (this.$refs.viewer) this.$refs.viewer.innerHTML = ''
      this.createRendition(cfi)
    },
    initEpub() {
      // Use axios to make request because we have token refresh logic in interceptor
      const customRequest = async (url) => {
        try {
          return this.$axios.$get(url, {
            responseType: 'arraybuffer'
          })
        } catch (error) {
          console.error('EpubReader.initEpub customRequest failed:', error)
          throw error
        }
      }

      console.log('[EpubReader] initEpub', this.url)
      /** @type {ePub.Book} */
      this.book = new ePub(this.url, {
        width: this.frameWidth,
        height: this.frameHeight,
        openAs: 'epub',
        requestMethod: this.isLocal ? null : customRequest
      })

      this.book.ready.then(() => {
        console.log('%c [EpubReader] Book ready', 'color:cyan;')
        if (!this.book) return
        this.isRtl = this.book.package?.metadata?.direction === 'rtl'
        if (this.flipper) this.flipper.rtl = this.isRtl
        this.buildTocFlat()

        let displayCfi = this.book.locations.start
        if (this.savedEbookLocation && this.book.spine.get(this.savedEbookLocation)) {
          displayCfi = this.savedEbookLocation
        }
        this.createRendition(displayCfi)

        // load ebook cfi locations
        const savedLocations = this.loadLocations()
        if (savedLocations) {
          this.book.locations.load(savedLocations)
          this.onLocationsReady()
        } else {
          this.book.locations.generate(100).then(() => {
            if (!this.book) return
            this.checkSaveLocations(this.book.locations.save())
            this.onLocationsReady()
          })
        }
        this.$emit('loaded', { chapters: this.chapters })
      })
    },
    measureFrame() {
      const frame = this.$refs.frame
      if (!frame) return false
      const w = Math.floor(frame.clientWidth)
      const h = Math.floor(frame.clientHeight)
      const changed = w !== this.frameWidth || h !== this.frameHeight
      this.frameWidth = w
      this.frameHeight = h
      return changed
    },
    onFrameResize() {
      clearTimeout(this.resizeTimeout)
      this.resizeTimeout = setTimeout(() => {
        // The status bar hides when a drag starts: do not re-layout under the finger
        if (this.flipper?.busy) return this.onFrameResize()
        if (this.measureFrame()) this.refreshUI(true)
      }, 60)
    },
    refreshUI(force) {
      if (!this.rendition?.resize || !this.frameWidth || !this.frameHeight) return
      this.flipper?.cancelAll()
      if (this.rendition.manager?.settings) {
        this.rendition.manager.settings.gap = this.computeGap(this.frameWidth)
      }
      this.invalidateSnapshots()
      this.$nextTick(() => {
        if (!this.rendition) return
        this.rendition.resize(this.frameWidth, this.frameHeight)
        this.updateSpread()
        this.schedulePrepare(400)
      })
    }
  },
  mounted() {
    this.measureFrame()
    const frame = this.$refs.frame
    // Not in data(): these hold DOM nodes and run every frame, Vue should not observe them
    this.snapshotters = [this.$refs.snapshots, this.$refs.backSnapshots].map((container) => new EpubSnapshotter({ host: frame, container, getRendition: () => this.rendition }))
    this.flipper = new PageFlipper({ host: frame, getLive: () => this.$refs.viewer, getSnapshot: () => this.snapshotters[0].take(), getBack: () => this.snapshotters[1].take(), getSpine: () => this.$refs.spine })
    this.flipper.setMode(this.ereaderSettings.pageTurn)
    this.flipper.setTheme({ paper: this.palette.bg, dark: this.palette.dark })

    if (window.ResizeObserver) {
      this.resizeObserver = new ResizeObserver(this.onFrameResize)
      this.resizeObserver.observe(frame)
    } else {
      window.addEventListener('resize', this.onFrameResize)
    }

    this.initEpub()
  },
  beforeDestroy() {
    clearTimeout(this.resizeTimeout)
    clearTimeout(this.prepareTimeout)
    clearTimeout(this.prepareBackTimeout)
    if (this.saveProgressTimeout) {
      // Flush pending progress
      clearTimeout(this.saveProgressTimeout)
      const location = this.safeCurrentLocation()
      if (location?.start?.cfi) {
        const payload = { ebookLocation: location.start.cfi }
        if (location.end?.percentage) payload.ebookProgress = location.end.percentage
        this.updateProgress(payload)
      }
    }
    this.resizeObserver?.disconnect()
    window.removeEventListener('resize', this.onFrameResize)
    this.flipper?.destroy()
    this.snapshotters?.forEach((snap) => snap.destroy())
    this.book?.destroy()
    this.book = null
  }
}
</script>

<style>
.epub-spine {
  left: calc(50% - 28px);
  width: 56px;
  background: linear-gradient(to right, rgba(0, 0, 0, 0) 0%, rgba(0, 0, 0, 0.05) 35%, rgba(0, 0, 0, 0.16) 50%, rgba(0, 0, 0, 0.05) 65%, rgba(0, 0, 0, 0) 100%);
}
.epub-spine-dark {
  background: linear-gradient(to right, rgba(0, 0, 0, 0) 0%, rgba(0, 0, 0, 0.18) 35%, rgba(0, 0, 0, 0.45) 50%, rgba(0, 0, 0, 0.18) 65%, rgba(0, 0, 0, 0) 100%);
}
</style>
