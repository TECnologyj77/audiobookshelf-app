<template>
  <div class="w-full h-full flex flex-col">
    <div ref="stage" style="touch-action: pinch-zoom" class="relative flex-grow min-h-0 flex items-center justify-center">
      <!-- The book: one page, or two pages side by side -->
      <div ref="page" class="isolate relative overflow-hidden" :class="{ 'shadow-lg': !hasBlankPage }" :style="{ width: bookWidth + 'px', height: pdfHeight + 'px', background: bookBackground }">
        <div ref="live" class="absolute inset-0" :style="{ background: bookBackground }">
          <div v-for="(slotPage, i) in slotPages" :key="i" class="absolute top-0 h-full overflow-hidden" :class="{ invisible: !visiblePages[i] }" :style="{ left: i * pdfWidth + 'px', width: pdfWidth + 'px', background: paper }">
            <pdf v-if="pdfSource" ref="pdfs" class="w-full" :src="pdfSource" :page="slotPage" :rotate="rotate" @error="error" @num-pages="numPagesLoaded" @link-clicked="linkClicked" @loaded="loadedEvt" @page-loaded="pageLoaded(i, $event)"></pdf>
          </div>
        </div>
        <div v-if="isSpread" ref="spine" class="epub-spine pointer-events-none absolute top-0 bottom-0 z-[33]" />
        <div v-if="loadedRatio > 0 && loadedRatio < 1" class="absolute top-0 left-0 h-1 bg-success z-50" :style="{ width: loadedRatio * 100 + '%' }" />
      </div>
    </div>

    <div class="flex-none h-8 w-full px-4 flex items-center" :style="{ color: mutedColor }">
      <div class="flex-grow" />
      <p class="text-xs">{{ pageLabel }} / {{ numPages }}</p>
    </div>
  </div>
</template>

<script>
import pdf from '@teckel/vue-pdf'
import PageFlipper from '@/utils/pageFlip'
import { snapshotElements } from '@/utils/elementSnapshot'
import { READER_PALETTES } from './EpubReader.vue'

export default {
  components: {
    pdf
  },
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
      rotate: 0,
      loadedRatio: 0,
      page: 1,
      numPages: 0,
      windowWidth: 0,
      windowHeight: 0,
      sourceVersion: 0,
      documentLoaded: false,
      slotPages: [1],
      spreadSetting: 'auto',
      isRefreshing: false,
      stageWidth: 0,
      stageHeight: 0,
      pageAspect: 1 / 1.414,
      theme: 'dark'
    }
  },
  computed: {
    userToken() {
      return this.$store.getters['user/getToken']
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
    palette() {
      return READER_PALETTES[this.theme] || READER_PALETTES.dark
    },
    paper() {
      // PDF pages are printed on white
      return '#ffffff'
    },
    mutedColor() {
      return this.palette.muted
    },
    pdfSource() {
      // The loading task is shared by both pages and kept out of data(): Vue should not observe pdf.js internals
      return this.sourceVersion ? this.loadingTask : null
    },
    /** Two pages side by side like an open book */
    isSpread() {
      if (this.spreadSetting === 'none') return false
      if (this.spreadSetting === 'both') return true
      // Auto: unfolded foldables (close to square) and anything wider, unless the pages are landscape (slides)
      const w = this.stageWidth
      return this.pageAspect <= 1 && w >= 600 && w >= this.stageHeight * 0.78
    },
    /** Page numbers on screen: [left, right], null for an empty side. Page 1 is the cover, on the right. */
    visiblePages() {
      if (!this.isSpread) return [this.page]
      const left = this.page - (this.page % 2)
      return [left || null, left + 1 <= Math.max(1, this.numPages) ? left + 1 : null]
    },
    firstVisiblePage() {
      return this.visiblePages.find((p) => p) || 1
    },
    lastVisiblePage() {
      return this.visiblePages.filter((p) => p).pop() || 1
    },
    pageLabel() {
      return this.firstVisiblePage === this.lastVisiblePage ? String(this.firstVisiblePage) : `${this.firstVisiblePage}–${this.lastVisiblePage}`
    },
    hasBlankPage() {
      return this.visiblePages.some((p) => !p)
    },
    bookBackground() {
      return this.isSpread ? this.palette.bg : this.paper
    },
    /** Width of one page */
    pdfWidth() {
      // Fit the whole book in the available area
      const w = ((this.stageWidth || window.innerWidth) - 8) / (this.isSpread ? 2 : 1)
      const h = (this.stageHeight || window.innerHeight) - 8
      return Math.max(100, Math.floor(Math.min(w, h * this.pageAspect)))
    },
    bookWidth() {
      return this.pdfWidth * (this.isSpread ? 2 : 1)
    },
    pdfHeight() {
      return Math.floor(this.pdfWidth / this.pageAspect)
    },
    isRtl() {
      return false
    },
    canGoNext() {
      return this.lastVisiblePage < this.numPages
    },
    canGoPrev() {
      return this.firstVisiblePage > 1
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
    savedPage() {
      if (!this.keepProgress) return 0

      // Validate ebookLocation is a number
      if (!this.userItemProgress?.ebookLocation || isNaN(this.userItemProgress.ebookLocation)) return 0
      return Number(this.userItemProgress.ebookLocation)
    },
    isPlayerOpen() {
      return this.$store.getters['getIsPlayerOpen']
    },
    ebookUrl() {
      const serverAddress = this.$store.getters['user/getServerAddress']
      return this.isLocal ? this.url : `${serverAddress}${this.url}`
    }
  },
  watch: {
    visiblePages: {
      immediate: true,
      handler(pages) {
        // An empty side keeps its last page loaded (hidden). A second page view stays once it was needed:
        // vue-pdf destroys the shared document when a view is removed.
        const slots = [...this.slotPages]
        pages.forEach((page, i) => {
          if (page) slots[i] = page
          else if (!slots[i]) slots[i] = 1
        })
        if (slots.join() !== this.slotPages.join()) this.slotPages = slots
      }
    },
    isSpread(val) {
      this.flipper?.cancelAll()
      this.flipper?.setSpread(val)
    }
  },
  methods: {
    async updateProgress() {
      if (!this.keepProgress) return

      if (!this.numPages) {
        console.error('Num pages not loaded')
        return
      }

      const payload = {
        ebookLocation: String(this.firstVisiblePage),
        ebookProgress: Math.max(0, Math.min(1, (Number(this.lastVisiblePage) - 1) / Number(this.numPages)))
      }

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
          console.error('PdfReader.updateProgress failed:', error)
        })
      }
    },
    loadedEvt() {
      // Every page view reports this, only the first one restores the position
      if (this.documentLoaded) return
      this.documentLoaded = true
      if (this.savedPage && this.savedPage > 0 && this.savedPage <= this.numPages) {
        this.page = this.savedPage
      }
    },
    numPagesLoaded(e) {
      if (!e) return

      this.numPages = e
    },
    goToPage(page) {
      if (page < 1 || page > this.numPages || this.visiblePages.includes(page)) return Promise.resolve()
      // Two pages: remember the left one, so folding the phone continues there
      this.page = this.isSpread ? Math.max(1, page - (page % 2)) : page
      this.updateProgress()
      return this.pagesDrawn()
    },
    linkClicked(page) {
      this.flipper ? this.flipper.turn(page > this.page ? 'next' : 'prev', () => this.goToPage(page), 'fade') : this.goToPage(page)
    },
    /** vue-pdf reports a page when it starts drawing it */
    pageLoaded(slot, page) {
      this.drawnPages[slot] = page
      this.pagesDrawn().then(this.updateAspect)
    },
    /** Resolves when the visible pages are on their canvas (heavy pages: do not wait forever) */
    pagesDrawn() {
      const startedAt = performance.now()
      return new Promise((resolve) => {
        const check = () => {
          const elapsed = performance.now() - startedAt
          const loaded = this.visiblePages.every((page, i) => !page || this.drawnPages[i] === page)
          if ((loaded && !this.isDrawing()) || elapsed > (loaded ? 700 : 1500)) return resolve()
          requestAnimationFrame(check)
        }
        requestAnimationFrame(check)
      })
    },
    pageViews() {
      return (this.$refs.pdfs || []).filter((view, i) => this.visiblePages[i])
    },
    pageCanvases() {
      return this.pageViews().map((view) => view.$el.querySelector('canvas'))
    },
    isDrawing() {
      // vue-pdf hides the annotation layer while the canvas is being drawn
      return this.pageViews().some((view) => view.$el.querySelector('.annotationLayer')?.style.visibility === 'hidden')
    },
    updateAspect() {
      clearTimeout(this.aspectTimeout)
      // Do not resize a page that is being turned
      if (this.flipper?.busy) {
        this.aspectTimeout = setTimeout(this.updateAspect, 150)
        return
      }
      const canvas = this.pageCanvases()[0]
      if (!canvas?.width || !canvas?.height) return
      const aspect = canvas.width / canvas.height
      if (Math.abs(aspect - this.pageAspect) > 0.01) this.pageAspect = aspect
    },
    prev() {
      if (!this.canGoPrev) return
      if (!this.flipper) return this.goToPage(this.firstVisiblePage - 1)
      return this.flipper.turn('prev', () => this.goToPage(this.firstVisiblePage - 1))
    },
    next() {
      if (!this.canGoNext) return
      if (!this.flipper) return this.goToPage(this.lastVisiblePage + 1)
      return this.flipper.turn('next', () => this.goToPage(this.lastVisiblePage + 1))
    },
    canDrag() {
      return !!this.flipper && !!this.numPages && !this.flipper.busy
    },
    beginDrag(direction, point) {
      if (!this.canDrag()) return false
      if (direction === 'next' && !this.canGoNext) return false
      if (direction === 'prev' && !this.canGoPrev) return false
      const target = direction === 'next' ? this.lastVisiblePage + 1 : this.firstVisiblePage - 1
      const from = this.firstVisiblePage
      return this.flipper.beginDrag(direction, point, {
        navigate: () => this.goToPage(target),
        revert: () => this.goToPage(from)
      })
    },
    updateDrag(point) {
      this.flipper?.updateDrag(point)
    },
    endDrag() {
      return this.flipper?.endDrag()
    },
    updateSettings(settings) {
      this.theme = settings?.theme || 'dark'
      this.spreadSetting = settings?.spread || 'auto'
      const mode = settings?.pageTurn === 'scroll' ? 'slide' : settings?.pageTurn
      this.flipper?.setMode(mode || 'curl')
      this.flipper?.setTheme({ paper: this.paper, dark: false })
    },
    takeSnapshot() {
      const snapshot = snapshotElements(this.$refs.page, this.pageCanvases(), this.paper)
      if (!snapshot) return null
      // Empty side next to the cover or after the last page
      this.visiblePages.forEach((page, i) => {
        if (page) return
        const blank = document.createElement('div')
        blank.style.cssText = `position:absolute;top:0;left:${i * this.pdfWidth}px;width:${this.pdfWidth}px;height:100%;background:${this.bookBackground};`
        snapshot.el.appendChild(blank)
      })
      return snapshot
    },
    measureStage() {
      clearTimeout(this.measureTimeout)
      // The status bar hides when a drag starts: do not re-layout under the finger
      if (this.flipper?.busy) {
        this.measureTimeout = setTimeout(this.measureStage, 150)
        return
      }
      const rect = this.$refs.stage?.getBoundingClientRect()
      if (!rect) return
      this.stageWidth = rect.width
      this.stageHeight = rect.height
    },
    async handleRefreshFailure() {
      try {
        console.log('[PdfReader] Handling refresh failure - logging out user')

        const serverConnectionConfigId = this.$store.getters['user/getServerConnectionConfigId']

        // Clear store
        await this.$store.dispatch('user/logout')

        if (serverConnectionConfigId) {
          // Clear refresh token for server connection config
          await this.$db.clearRefreshToken(serverConnectionConfigId)
        }

        if (window.location.pathname !== '/connect') {
          window.location.href = '/connect?error=refreshTokenFailed&serverConnectionConfigId=' + serverConnectionConfigId
        }
      } catch (error) {
        console.error('[PdfReader] Failed to handle refresh failure:', error)
      }
    },
    async refreshToken() {
      if (this.isRefreshing) return
      this.isRefreshing = true
      // Cannot use axios with this pdf reader so we need to handle the refresh separately
      // Should work on migrating to a different pdf reader in the future
      const newAccessToken = await this.$store.dispatch('user/refreshToken').catch((error) => {
        console.error('Failed to refresh token', error)
        return null
      })
      if (!newAccessToken) {
        this.handleRefreshFailure()
        return
      }

      this.loadDocument(newAccessToken)
      this.isRefreshing = false
    },
    async error(err) {
      if (err && err.status === 401) {
        console.log('Received 401 error, refreshing token')
        await this.refreshToken()
        return
      }
      console.error(err)
    },
    screenOrientationChange() {
      this.windowWidth = window.innerWidth
      this.windowHeight = window.innerHeight
      this.measureStage()
    },
    loadDocument(token) {
      this.documentLoaded = false
      this.drawnPages = []
      this.loadingTask = pdf.createLoadingTask(
        {
          url: this.ebookUrl,
          httpHeaders: {
            Authorization: `Bearer ${token}`
          }
        },
        {
          onProgress: ({ loaded, total }) => {
            this.loadedRatio = total ? Math.min(loaded / total, 1) : 0
          }
        }
      )
      this.sourceVersion++
    },
    init() {
      this.loadDocument(this.userToken)
    }
  },
  mounted() {
    this.windowWidth = window.innerWidth
    this.windowHeight = window.innerHeight

    if (screen.orientation) {
      // Not available on ios
      screen.orientation.addEventListener('change', this.screenOrientationChange)
    } else {
      document.addEventListener('orientationchange', this.screenOrientationChange)
    }
    window.addEventListener('resize', this.screenOrientationChange)

    this.measureStage()
    if (window.ResizeObserver) {
      this.resizeObserver = new ResizeObserver(() => this.measureStage())
      this.resizeObserver.observe(this.$refs.stage)
    }
    this.flipper = new PageFlipper({ host: this.$refs.page, getLive: () => this.$refs.live, getSnapshot: () => this.takeSnapshot(), getBack: () => (this.isDrawing() ? null : this.takeSnapshot()), getSpine: () => this.$refs.spine })
    this.flipper.setSpread(this.isSpread)
    this.flipper.setTheme({ paper: this.paper, dark: false })

    this.init()
  },
  beforeDestroy() {
    if (screen.orientation) {
      // Not available on ios
      screen.orientation.removeEventListener('change', this.screenOrientationChange)
    } else {
      document.removeEventListener('orientationchange', this.screenOrientationChange)
    }
    window.removeEventListener('resize', this.screenOrientationChange)
    this.resizeObserver?.disconnect()
    clearTimeout(this.measureTimeout)
    clearTimeout(this.aspectTimeout)
    this.flipper?.destroy()
  }
}
</script>
