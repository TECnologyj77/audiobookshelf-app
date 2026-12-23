<template>
  <div id="comic-reader" class="w-full h-full flex flex-col">
    <modals-modal v-model="showInfoMenu" height="90%">
      <div class="w-full h-full overflow-hidden absolute top-0 left-0 flex items-center justify-center" @click.stop="showInfoMenu = false">
        <div class="w-full overflow-x-hidden overflow-y-auto bg-bg rounded-lg border border-border text-fg" style="max-height: 75%" @click.stop>
          <div v-for="key in comicMetadataKeys" :key="key" class="w-full px-2 py-1">
            <p class="text-xs">
              <strong>{{ key }}</strong>
              : {{ comicMetadata[key] }}
            </p>
          </div>
        </div>
      </div>
    </modals-modal>

    <div ref="stage" style="touch-action: pinch-zoom" class="relative flex-grow min-h-0 overflow-hidden flex items-center justify-center">
      <!-- The book: as large as its pages. One page, or two pages side by side that meet in the middle -->
      <div ref="book" class="isolate relative flex-none overflow-hidden" :style="{ width: bookWidth + 'px', height: bookHeight + 'px' }">
        <div ref="live" class="absolute inset-0" :style="{ background: paper }">
          <img v-for="(cell, i) in cells" :key="i" ref="imgs" :src="cell.src" class="absolute top-0 h-full object-contain" :style="{ left: cell.left, width: cell.width, maxWidth: 'none', objectPosition: cell.align }" draggable="false" />
        </div>
        <div v-if="shownAsSpread && cells.length" ref="spine" class="epub-spine pointer-events-none absolute z-[33]" :style="{ top: (bookHeight - printHeight) / 2 + 'px', height: printHeight + 'px' }" />
      </div>

      <div v-show="loading" class="w-full h-full absolute top-0 left-0 flex items-center justify-center z-50">
        <ui-loading-indicator />
      </div>
    </div>

    <div class="flex-none h-8 w-full px-4 flex items-center" :style="{ color: palette.muted }">
      <div class="flex-grow" />
      <p class="text-xs">{{ pageLabel }} / {{ numPages }}</p>
    </div>

    <modals-dialog v-model="showPageMenu" :items="pageItems" :selected="page" :width="360" item-padding-y="8px" @action="jumpToPage" />
  </div>
</template>

<script>
import Path from 'path'
import { Archive } from 'libarchive.js/main.js'
import { CompressedFile } from 'libarchive.js/src/compressed-file'
import PageFlipper from '@/utils/pageFlip'
import { snapshotElements, imageReady } from '@/utils/elementSnapshot'
import { READER_PALETTES } from './EpubReader.vue'

// Wider than this: the image is a double page
const WIDE_ASPECT = 1.1
const MAX_CACHED_PAGES = 8

Archive.init({
  workerUrl: '/libarchive/worker-bundle.js'
})

export default {
  props: {
    url: String,
    libraryItem: {
      type: Object,
      default: () => {}
    },
    isLocal: Boolean,
    keepProgress: Boolean,
    showingToolbar: Boolean
  },
  data() {
    return {
      loading: false,
      pages: null,
      filesObject: null,
      /** Pages on screen in reading order: [{ page, src, aspect }] */
      shown: [],
      shownAsSpread: false,
      page: 0,
      numPages: 0,
      showPageMenu: false,
      showInfoMenu: false,
      loadTimeout: null,
      loadedFirstPage: false,
      comicMetadata: null,
      pageMenuWidth: 256,
      theme: 'dark',
      spreadSetting: 'auto',
      stageWidth: 0,
      stageHeight: 0,
      bookWidth: 0,
      bookHeight: 0
    }
  },
  watch: {
    url: {
      immediate: true,
      handler() {
        this.extract()
      }
    },
    isSpread(val) {
      this.flipper?.cancelAll()
      this.flipper?.setSpread(val)
      this.updateBookSize()
      if (!this.page) return
      const page = this.page
      this.showPages(() => this.pagesAround(page), false)
    },
    isRtl(val) {
      if (this.flipper) this.flipper.rtl = val
    }
  },
  computed: {
    libraryItemId() {
      return this.libraryItem?.id
    },
    palette() {
      return READER_PALETTES[this.theme] || READER_PALETTES.dark
    },
    paper() {
      return this.palette.bg
    },
    isRtl() {
      // ComicInfo.xml
      const info = this.comicMetadata?.ComicInfo || this.comicMetadata
      return info?.Manga === 'YesAndRightToLeft'
    },
    /** Two pages side by side like an open book */
    isSpread() {
      if (this.spreadSetting === 'none') return false
      if (this.spreadSetting === 'both') return true
      // Auto: unfolded foldables (close to square) and anything wider
      return this.stageWidth >= 600 && this.stageWidth >= this.stageHeight * 0.78
    },
    /** Where the shown pages go. Pages lie against the spine, a double page takes the full width. */
    cells() {
      const [first] = this.shown
      if (!first) return []
      if (!this.shownAsSpread || (this.shown.length === 1 && first.aspect > WIDE_ASPECT)) {
        return [{ src: first.src, aspect: first.aspect, left: '0', width: '100%', align: 'center' }]
      }
      return this.shown.map(({ page, src, aspect }, i) => {
        // The cover has nothing before it
        const isSecond = i === 1 || page === 1
        const isLeft = isSecond === this.isRtl
        return { src, aspect, left: isLeft ? '0' : '50%', width: '50%', align: isLeft ? 'right center' : 'left center' }
      })
    },
    /** Height of the pages on screen */
    printHeight() {
      const heights = this.cells.map((cell) => (cell.aspect ? (this.bookWidth * parseInt(cell.width)) / 100 / cell.aspect : this.bookHeight))
      return Math.min(this.bookHeight, Math.max(0, ...heights))
    },
    lastShownPage() {
      return this.shown.length ? this.shown[this.shown.length - 1].page : this.page
    },
    pageLabel() {
      return this.lastShownPage === this.page ? String(this.page) : `${this.page}\u2013${this.lastShownPage}`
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
    comicMetadataKeys() {
      return this.comicMetadata ? Object.keys(this.comicMetadata) : []
    },
    canGoNext() {
      return this.lastShownPage < this.numPages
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
    selectedCleanedPage() {
      return this.cleanedPageNames[this.page - 1]
    },
    cleanedPageNames() {
      return (
        this.pages?.map((p) => {
          if (p.length > 40) {
            let firstHalf = p.slice(0, 18)
            let lastHalf = p.slice(p.length - 17)
            return `${firstHalf} ... ${lastHalf}`
          }
          return p
        }) || []
      )
    },
    pageItems() {
      let index = 1
      return this.cleanedPageNames.map((p) => {
        return {
          text: p,
          value: index++
        }
      })
    },
    isPlayerOpen() {
      return this.$store.getters['getIsPlayerOpen']
    }
  },
  methods: {
    async updateProgress() {
      if (!this.keepProgress) return

      if (!this.numPages) {
        console.error('Num pages not loaded')
        return
      }
      if (this.savedPage === this.page) {
        return
      }

      const payload = {
        ebookLocation: String(this.page),
        ebookProgress: Math.max(0, Math.min(1, (Number(this.lastShownPage) - 1) / Number(this.numPages)))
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
          console.error('ComicReader.updateProgress failed:', error)
        })
      }
    },
    clickShowInfoMenu() {
      this.showInfoMenu = !this.showInfoMenu
      this.showPageMenu = false
    },
    clickShowPageMenu() {
      if (!this.numPages) return
      this.showPageMenu = !this.showPageMenu
      this.showInfoMenu = false
    },
    isWide(page) {
      return !!this.widePages?.has(page)
    },
    /** One or two pages, starting with this one */
    pagesFrom(page) {
      if (page > this.numPages) return []
      const alone = !this.isSpread || page === 1 || page === this.numPages || this.isWide(page) || this.isWide(page + 1)
      return alone ? [page] : [page, page + 1]
    },
    /** One or two pages, ending with this one */
    pagesUntil(page) {
      if (page < 1) return []
      const alone = !this.isSpread || page <= 2 || this.isWide(page) || this.isWide(page - 1)
      return alone ? [page] : [page - 1, page]
    },
    /** The page and its neighbour, counted from the cover like in a printed book */
    pagesAround(page) {
      if (!this.isSpread) return [page]
      let pages = this.pagesFrom(1)
      while (pages.length && pages[pages.length - 1] < page) pages = this.pagesFrom(pages[pages.length - 1] + 1)
      return pages
    },
    /**
     * @param {() => number[]} getPages - asked again after loading, a page may turn out to be a double page
     * @param {boolean} [save] - save the reading position
     */
    async showPages(getPages, save = true) {
      let pages = getPages()
      if (!pages.length) return
      const token = (this.showToken = {})
      this.showPageMenu = false
      this.setLoadTimeout()
      let loaded = []
      for (;;) {
        loaded = await Promise.all(pages.map((page) => this.loadPage(page)))
        if (this.showToken !== token) return
        const confirmed = getPages()
        if (confirmed.join() === pages.join()) break
        pages = confirmed
      }
      clearTimeout(this.loadTimeout)
      this.loading = false
      if (loaded.some(({ src }) => !src)) this.$toast.error('Read page file failed')
      this.shown = pages.map((page, i) => ({ page, ...loaded[i] }))
      this.shownAsSpread = this.isSpread
      this.page = pages[0]
      if (save) this.updateProgress()
      await this.$nextTick()
      await Promise.all((this.$refs.imgs || []).map((img) => imageReady(img)))
      this.preload(token)
    },
    /** Get the pages before and after ready, one at a time so a page turn never has to wait for long */
    async preload(token) {
      const count = this.isSpread ? 2 : 1
      const pages = []
      for (let i = 1; i <= count; i++) pages.push(this.lastShownPage + i)
      for (let i = 1; i <= count; i++) pages.push(this.page - i)
      for (const page of pages) {
        if (this.showToken !== token) return
        if (page >= 1 && page <= this.numPages) await this.loadPage(page)
      }
    },
    next() {
      if (!this.canGoNext) return
      const show = () => this.showNext()
      return this.flipper ? this.flipper.turn('next', show) : show()
    },
    prev() {
      if (!this.canGoPrev) return
      const show = () => this.showPrev()
      return this.flipper ? this.flipper.turn('prev', show) : show()
    },
    showNext() {
      const page = this.lastShownPage + 1
      return this.showPages(() => this.pagesFrom(page))
    },
    showPrev() {
      const page = this.page - 1
      return this.showPages(() => this.pagesUntil(page))
    },
    jumpToPage(page) {
      this.showPageMenu = false
      if (this.shown.some((shown) => shown.page === page)) return
      const show = () => this.showPages(() => this.pagesAround(page))
      return this.flipper ? this.flipper.turn(page > this.page ? 'next' : 'prev', show, 'fade') : show()
    },
    canDrag() {
      return !!this.flipper && !!this.numPages && !this.loading && !this.flipper.busy
    },
    beginDrag(direction, point) {
      if (!this.canDrag()) return false
      if (direction === 'next' && !this.canGoNext) return false
      if (direction === 'prev' && !this.canGoPrev) return false
      const from = this.shown.map(({ page }) => page)
      return this.flipper.beginDrag(direction, point, {
        navigate: () => (direction === 'next' ? this.showNext() : this.showPrev()),
        revert: () => this.showPages(() => from)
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
      this.flipper?.setTheme({ paper: this.palette.bg, dark: this.palette.dark })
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
      this.updateBookSize()
    },
    /** Fit the largest page seen so far, so the book keeps its size while pages are turned */
    updateBookSize() {
      clearTimeout(this.bookSizeTimeout)
      // Do not resize a page that is being turned
      if (this.flipper?.busy) {
        this.bookSizeTimeout = setTimeout(this.updateBookSize, 150)
        return
      }
      const columns = this.isSpread ? 2 : 1
      const maxWidth = this.stageWidth / columns
      let width = 0
      let height = 0
      for (const aspect of this.aspects) {
        // A double page covers both columns
        const pageAspect = this.isSpread && aspect > WIDE_ASPECT ? aspect / 2 : aspect
        const pageWidth = Math.min(maxWidth, this.stageHeight * pageAspect)
        width = Math.max(width, pageWidth)
        height = Math.max(height, pageWidth / pageAspect)
      }
      this.bookWidth = Math.round(width || maxWidth) * columns
      this.bookHeight = Math.round(height || this.stageHeight)
    },
    setLoadTimeout() {
      clearTimeout(this.loadTimeout)
      this.loadTimeout = setTimeout(() => {
        this.loading = true
      }, 150)
    },
    /** @returns {Promise<{src: string|null, aspect: number|null}>} never rejects */
    loadPage(page) {
      const cached = this.pageCache.get(page)
      // Last used pages stay at the end
      this.pageCache.delete(page)
      const promise = cached || this.extractPage(page)
      this.pageCache.set(page, promise)
      if (this.pageCache.size > MAX_CACHED_PAGES) this.pageCache.delete(this.pageCache.keys().next().value)
      return promise
    },
    extractPage(page) {
      // libarchive mixes up its answers when files are extracted at the same time
      const file = this.extractQueue.then(() => this.filesObject[this.pages[page - 1]].extract())
      this.extractQueue = file.catch(() => {})
      return file
        .then(this.readImage)
        .then((image) => {
          if (image.aspect && !this.aspects.has(image.aspect)) {
            this.aspects.add(image.aspect)
            this.updateBookSize()
          }
          if (image.aspect > WIDE_ASPECT && !this.isWide(page)) {
            this.widePages.add(page)
            this.saveWidePages()
          }
          return image
        })
        .catch((error) => {
          console.error('[ComicReader] Failed to read page', page, error)
          this.pageCache.delete(page)
          return { src: null, aspect: null }
        })
    },
    async readImage(file) {
      const src = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result)
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(file)
      })
      const img = new Image()
      const aspect = await new Promise((resolve) => {
        img.onload = () => resolve(img.naturalWidth / img.naturalHeight || null)
        img.onerror = () => resolve(null)
        img.src = src
      })
      return { src, aspect }
    },
    /** Double pages shift which pages belong together, remember them for the next time the comic is opened */
    loadWidePages() {
      try {
        this.widePages = new Set(JSON.parse(localStorage.getItem(`comicWidePages-${this.libraryItemId}`)) || [])
      } catch (error) {
        this.widePages = new Set()
      }
    },
    saveWidePages() {
      try {
        localStorage.setItem(`comicWidePages-${this.libraryItemId}`, JSON.stringify([...this.widePages]))
      } catch (error) {
        console.error('[ComicReader] Failed to save double pages', error)
      }
    },
    async extract() {
      this.loading = true
      // Not in data(): no need for Vue to observe these
      this.pageCache = new Map()
      this.extractQueue = Promise.resolve()
      this.widePages = new Set()
      this.aspects = new Set()

      // TODO: Handle JWT auth refresh
      const buff = await this.$axios.$get(this.url, {
        responseType: 'blob'
      })

      const archive = await Archive.open(buff)
      const originalFilesObject = await archive.getFilesObject()
      // to support images in subfolders we need to flatten the object
      //   ref: https://github.com/advplyr/audiobookshelf/issues/811
      this.filesObject = this.flattenFilesObject(originalFilesObject)
      console.log('Extracted files object', this.filesObject)
      var filenames = Object.keys(this.filesObject)
      this.parseFilenames(filenames)

      var xmlFile = filenames.find((f) => (Path.extname(f) || '').toLowerCase() === '.xml')
      if (xmlFile) await this.extractXmlFile(xmlFile)
      this.loadWidePages()

      this.numPages = this.pages.length

      // Calculate page menu size
      const largestFilename = this.cleanedPageNames
        .map((p) => p)
        .sort((a, b) => a.length - b.length)
        .pop()
      const pEl = document.createElement('p')
      pEl.innerText = largestFilename
      pEl.style.fontSize = '0.875rem'
      pEl.style.opacity = 0
      pEl.style.position = 'absolute'
      document.body.appendChild(pEl)
      const textWidth = pEl.getBoundingClientRect()?.width
      if (textWidth) {
        this.pageMenuWidth = textWidth + (16 + 5 + 2 + 5)
      }
      pEl.remove()

      if (this.pages.length) {
        this.loading = false

        const startPage = this.savedPage > 0 && this.savedPage <= this.numPages ? this.savedPage : 1
        await this.showPages(() => this.pagesAround(startPage))
        this.loadedFirstPage = true

        this.$emit('loaded', {
          hasMetadata: this.comicMetadata
        })
      } else {
        this.$toast.error('Unable to extract pages')
        this.loading = false
      }
    },
    flattenFilesObject(filesObject) {
      const flattenObject = (obj, prefix = '') => {
        var _obj = {}
        for (const key in obj) {
          const newKey = prefix ? prefix + '/' + key : key
          if (obj[key] instanceof CompressedFile) {
            _obj[newKey] = obj[key]
          } else if (!key.startsWith('_') && typeof obj[key] === 'object' && !Array.isArray(obj[key])) {
            _obj = {
              ..._obj,
              ...flattenObject(obj[key], newKey)
            }
          } else {
            _obj[newKey] = obj[key]
          }
        }
        return _obj
      }
      return flattenObject(filesObject)
    },
    async extractXmlFile(filename) {
      try {
        const file = await this.filesObject[filename].extract()
        this.comicMetadata = this.$xmlToJson(await file.text())
        console.log('Metadata', this.comicMetadata)
      } catch (error) {
        console.error(error)
      }
    },
    parseImageFilename(filename) {
      var basename = Path.basename(filename, Path.extname(filename))
      var numbersinpath = basename.match(/\d+/g)
      if (!numbersinpath?.length) {
        return {
          index: -1,
          filename
        }
      } else {
        return {
          index: Number(numbersinpath[numbersinpath.length - 1]),
          filename
        }
      }
    },
    parseFilenames(filenames) {
      const acceptableImages = ['.jpeg', '.jpg', '.png', '.webp']
      var imageFiles = filenames.filter((f) => {
        return acceptableImages.includes((Path.extname(f) || '').toLowerCase())
      })
      var imageFileObjs = imageFiles.map((img) => {
        return this.parseImageFilename(img)
      })

      var imagesWithNum = imageFileObjs.filter((i) => i.index >= 0)
      var orderedImages = imagesWithNum.sort((a, b) => a.index - b.index).map((i) => i.filename)
      var noNumImages = imageFileObjs.filter((i) => i.index < 0)
      orderedImages = orderedImages.concat(noNumImages.map((i) => i.filename))

      this.pages = orderedImages
    }
  },
  mounted() {
    this.measureStage()
    if (window.ResizeObserver) {
      this.resizeObserver = new ResizeObserver(() => this.measureStage())
      this.resizeObserver.observe(this.$refs.stage)
    }
    const copyPage = () => snapshotElements(this.$refs.book, this.$refs.imgs || [], this.paper)
    this.flipper = new PageFlipper({ host: this.$refs.book, getLive: () => this.$refs.live, getSnapshot: copyPage, getBack: copyPage, getSpine: () => this.$refs.spine })
    this.flipper.rtl = this.isRtl
    this.flipper.setSpread(this.isSpread)
    this.flipper.setTheme({ paper: this.palette.bg, dark: this.palette.dark })
  },
  beforeDestroy() {
    this.showToken = null
    clearTimeout(this.loadTimeout)
    clearTimeout(this.measureTimeout)
    clearTimeout(this.bookSizeTimeout)
    this.resizeObserver?.disconnect()
    this.flipper?.destroy()
  }
}
</script>

<style scoped>
#comic-reader {
  height: 100%;
  max-height: 100%;
}
</style>
