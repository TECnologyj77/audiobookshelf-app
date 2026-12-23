<template>
  <div class="w-full h-full flex flex-col">
    <div ref="stage" style="touch-action: pinch-zoom" class="relative flex-grow min-h-0 flex items-center justify-center">
      <!-- The page is the paper that turns -->
      <div ref="page" class="isolate relative overflow-hidden shadow-lg" :style="{ width: pdfWidth + 'px', height: pdfHeight + 'px', background: paper }">
        <div ref="live" class="absolute inset-0" :style="{ background: paper }">
          <pdf v-if="pdfDocInitParams" ref="pdf" class="w-full" :src="pdfDocInitParams" :page="page" :rotate="rotate" @progress="loadedRatio = $event" @error="error" @num-pages="numPagesLoaded" @link-clicked="linkClicked" @loaded="loadedEvt" @page-loaded="pageLoaded"></pdf>
        </div>
        <div v-if="loadedRatio > 0 && loadedRatio < 1" class="absolute top-0 left-0 h-1 bg-success z-50" :style="{ width: loadedRatio * 100 + '%' }" />
      </div>
    </div>

    <div class="flex-none h-8 w-full px-4 flex items-center" :style="{ color: mutedColor }">
      <div class="flex-grow" />
      <p class="text-xs">{{ page }} / {{ numPages }}</p>
    </div>
  </div>
</template>

<script>
import pdf from '@teckel/vue-pdf'
import PageFlipper from '@/utils/pageFlip'
import { snapshotElements, waitForEvent } from '@/utils/elementSnapshot'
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
      pdfDocInitParams: null,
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
    pdfWidth() {
      // Fit the whole page in the available area (portrait phones, unfolded foldables and tablets)
      const w = this.stageWidth || window.innerWidth
      const h = this.stageHeight || window.innerHeight
      return Math.max(100, Math.floor(Math.min(w - 8, (h - 8) * this.pageAspect)))
    },
    pdfHeight() {
      return Math.floor(this.pdfWidth / this.pageAspect)
    },
    isRtl() {
      return false
    },
    canGoNext() {
      return this.page < this.numPages
    },
    canGoPrev() {
      return this.page > 1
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
  methods: {
    async updateProgress() {
      if (!this.keepProgress) return

      if (!this.numPages) {
        console.error('Num pages not loaded')
        return
      }

      const payload = {
        ebookLocation: String(this.page),
        ebookProgress: Math.max(0, Math.min(1, (Number(this.page) - 1) / Number(this.numPages)))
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
      if (this.savedPage && this.savedPage > 0 && this.savedPage <= this.numPages) {
        this.page = this.savedPage
      }
    },
    numPagesLoaded(e) {
      if (!e) return

      this.numPages = e
    },
    goToPage(page) {
      if (page < 1 || page > this.numPages || page === this.page) return Promise.resolve()
      const rendered = this.$refs.pdf ? waitForEvent(this, 'pdf-page-rendered', 1500) : Promise.resolve()
      this.page = page
      this.updateProgress()
      return rendered
    },
    linkClicked(page) {
      this.flipper ? this.flipper.turn(page > this.page ? 'next' : 'prev', () => this.goToPage(page), 'fade') : this.goToPage(page)
    },
    pageLoaded() {
      // The event fires when drawing starts. Wait until the page is on the canvas (but not forever for heavy pages)
      const startedAt = performance.now()
      const check = () => {
        if (this.isDrawing() && performance.now() - startedAt < 600) return requestAnimationFrame(check)
        const canvas = this.$refs.pdf?.$el?.querySelector('canvas')
        if (canvas?.width && canvas?.height) {
          const aspect = canvas.width / canvas.height
          if (Math.abs(aspect - this.pageAspect) > 0.01) this.pageAspect = aspect
        }
        this.$emit('pdf-page-rendered')
      }
      requestAnimationFrame(check)
    },
    isDrawing() {
      // vue-pdf hides the annotation layer while the canvas is being drawn
      return this.$refs.pdf?.$el?.querySelector('.annotationLayer')?.style.visibility === 'hidden'
    },
    prev() {
      if (!this.canGoPrev) return
      if (!this.flipper) return this.goToPage(this.page - 1)
      return this.flipper.turn('prev', () => this.goToPage(this.page - 1))
    },
    next() {
      if (!this.canGoNext) return
      if (!this.flipper) return this.goToPage(this.page + 1)
      return this.flipper.turn('next', () => this.goToPage(this.page + 1))
    },
    canDrag() {
      return !!this.flipper && !!this.numPages && !this.flipper.busy
    },
    beginDrag(direction, point) {
      if (!this.canDrag()) return false
      if (direction === 'next' && !this.canGoNext) return false
      if (direction === 'prev' && !this.canGoPrev) return false
      const target = direction === 'next' ? this.page + 1 : this.page - 1
      const from = this.page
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
      const mode = settings?.pageTurn === 'scroll' ? 'slide' : settings?.pageTurn
      this.flipper?.setMode(mode || 'curl')
      this.flipper?.setTheme({ paper: this.paper, dark: false })
    },
    takeSnapshot() {
      const canvases = Array.from(this.$refs.pdf?.$el?.querySelectorAll('canvas') || [])
      return snapshotElements(this.$refs.page, canvases, this.paper)
    },
    measureStage() {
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

      // Force Vue to re-render the PDF component by creating a new object
      this.pdfDocInitParams = {
        url: this.ebookUrl,
        httpHeaders: {
          Authorization: `Bearer ${newAccessToken}`
        }
      }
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
    init() {
      this.pdfDocInitParams = {
        url: this.ebookUrl,
        httpHeaders: {
          Authorization: `Bearer ${this.userToken}`
        }
      }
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
    this.flipper = new PageFlipper({ host: this.$refs.page, getLive: () => this.$refs.live, getSnapshot: () => this.takeSnapshot(), getBack: () => (this.isDrawing() ? null : this.takeSnapshot()) })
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
    this.flipper?.destroy()
  }
}
</script>
