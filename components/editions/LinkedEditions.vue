<template>
  <div v-if="isBook && (editions.length || canLink)" class="w-full py-3">
    <div class="flex items-center mb-2">
      <p class="text-fg-muted uppercase text-sm flex-grow">{{ editions.length ? $strings.HeaderAlsoAvailableAs : $strings.HeaderOtherEditions }}</p>
      <button v-if="canLink" type="button" class="flex items-center text-sm text-fg-muted px-1 py-1" @click="openLinkSheet"><span class="material-symbols text-base mr-1">add_link</span>{{ $strings.ButtonLinkEdition }}</button>
    </div>

    <!-- Listen from where you stopped reading -->
    <div v-if="handoff" class="flex items-center rounded-lg bg-success/15 border border-success/40 px-3 py-2 mb-2" @click="playFromReading">
      <span class="material-symbols text-2xl text-success mr-3">auto_stories</span>
      <div class="flex-grow min-w-0">
        <p class="text-sm font-semibold">{{ $strings.ButtonListenFromReading }}</p>
        <p class="text-xs text-fg-muted truncate">{{ $getString('MessageYouReadTo', [handoff.percent, $secondsToTimestamp(handoff.time)]) }}</p>
      </div>
      <span class="material-symbols text-3xl text-success fill">play_circle</span>
    </div>

    <div v-for="edition in editions" :key="edition.id" class="flex items-center rounded-lg bg-primary/60 border border-border px-2 py-2 mb-2">
      <div class="flex-none cursor-pointer" @click="openEdition(edition)">
        <covers-book-cover :library-item="edition.libraryItem" :width="48" :book-cover-aspect-ratio="bookCoverAspectRatio" />
      </div>
      <div class="flex-grow min-w-0 px-3 cursor-pointer" @click="openEdition(edition)">
        <div class="flex items-center flex-wrap gap-1 mb-0.5">
          <span v-if="edition.hasAudio" class="edition-chip"><span class="material-symbols text-sm mr-0.5">headphones</span>{{ $strings.LabelAudiobook }}</span>
          <span v-if="edition.hasEbook" class="edition-chip"><span class="material-symbols text-sm mr-0.5">auto_stories</span>{{ ebookFormatOf(edition) || $strings.LabelEbook }}</span>
          <span v-if="edition.localLibraryItem" class="material-symbols text-sm text-success" :title="$strings.LabelDownloaded">download_done</span>
          <span v-if="edition.manual" class="material-symbols text-sm text-fg-muted" :title="$strings.LabelLinkedManually">link</span>
        </div>
        <p class="text-sm truncate">{{ titleOf(edition) }}</p>
        <p class="text-xs text-fg-muted truncate">{{ subtitleOf(edition) }}</p>
        <div v-if="progressOf(edition) > 0" class="h-0.5 w-full bg-fg/10 rounded mt-1 overflow-hidden">
          <div class="h-full bg-yellow-400" :style="{ width: Math.round(progressOf(edition) * 100) + '%' }" />
        </div>
      </div>
      <div class="flex-none flex items-center">
        <button v-if="selfHasAudio && edition.hasEbook" type="button" class="edition-action" @click="readAlong(edition)">
          <span class="material-symbols text-lg">menu_book</span>
          <span class="text-xs">{{ $strings.ButtonReadAlong }}</span>
        </button>
        <button v-else-if="selfHasEbook && edition.hasAudio" type="button" class="edition-action" @click="listenAlong">
          <span class="material-symbols text-lg">headphones</span>
          <span class="text-xs">{{ $strings.ButtonListenAlong }}</span>
        </button>
        <button type="button" class="w-8 h-10 flex items-center justify-center text-fg-muted" :aria-label="$strings.ButtonNotSameBook" @click="confirmUnlink(edition)">
          <span class="material-symbols text-lg">link_off</span>
        </button>
      </div>
    </div>

    <!-- Manual link sheet -->
    <div v-if="showLinkSheet" class="fixed inset-0 z-50 flex items-end justify-center bg-black/60" @click.self="showLinkSheet = false">
      <div class="w-full max-w-xl bg-bg rounded-t-2xl p-4 flex flex-col" style="max-height: 80vh; padding-bottom: calc(1rem + env(safe-area-inset-bottom))">
        <div class="flex items-center mb-3">
          <p class="text-lg font-semibold flex-grow">{{ $strings.HeaderLinkEdition }}</p>
          <button type="button" class="w-9 h-9 flex items-center justify-center" :aria-label="$strings.ButtonClose" @click="showLinkSheet = false"><span class="material-symbols">close</span></button>
        </div>
        <p class="text-xs text-fg-muted mb-2">{{ $strings.MessageLinkEditionInfo }}</p>
        <ui-text-input v-model="linkQuery" :placeholder="$strings.PlaceholderSearchTitle" prepend-icon="search" class="mb-3" @input="searchDebounced" />
        <div class="overflow-y-auto flex-grow min-h-[8rem]">
          <div v-if="linkSearching" class="py-6 flex justify-center"><widgets-loading-spinner /></div>
          <p v-else-if="linkQuery && !linkResults.length" class="text-sm text-fg-muted text-center py-6">{{ $strings.MessageNoResults }}</p>
          <div v-for="item in linkResults" :key="item.id" class="flex items-center py-2 border-b border-border/50 cursor-pointer" @click="linkTo(item)">
            <covers-book-cover :library-item="item" :width="36" :book-cover-aspect-ratio="bookCoverAspectRatio" />
            <div class="flex-grow min-w-0 px-3">
              <p class="text-sm truncate">{{ item.media.metadata.title }}</p>
              <p class="text-xs text-fg-muted truncate">{{ item.media.metadata.authorName || '' }}</p>
            </div>
            <span v-if="itemHasAudioFn(item)" class="material-symbols text-base text-fg-muted mr-1">headphones</span>
            <span v-if="itemHasEbookFn(item)" class="material-symbols text-base text-fg-muted mr-1">auto_stories</span>
            <span class="material-symbols text-lg text-success">add_link</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import { Dialog } from '@capacitor/dialog'
import { getAuthorNames, getItemTitle, itemHasAudio, itemHasEbook } from '@/utils/editions'
import { loadSyncMap } from '@/utils/readAlong'

export default {
  props: {
    libraryItem: {
      type: Object,
      default: () => null
    },
    bookCoverAspectRatio: Number
  },
  data() {
    return {
      editions: [],
      showLinkSheet: false,
      linkQuery: '',
      linkResults: [],
      linkSearching: false,
      searchTimeout: null
    }
  },
  watch: {
    libraryItem: {
      handler(newVal, oldVal) {
        if (newVal?.id !== oldVal?.id) this.load()
      }
    }
  },
  computed: {
    isBook() {
      return this.libraryItem?.mediaType === 'book'
    },
    localItem() {
      if (!this.libraryItem) return null
      return this.libraryItem.isLocal ? this.libraryItem : this.libraryItem.localLibraryItem || null
    },
    selfHasAudio() {
      return itemHasAudio(this.libraryItem) || itemHasAudio(this.localItem)
    },
    selfHasEbook() {
      return itemHasEbook(this.libraryItem) || itemHasEbook(this.localItem)
    },
    serverAddress() {
      return this.$store.getters['user/getServerAddress']
    },
    serverItemId() {
      const item = this.libraryItem
      if (!item) return null
      if (!item.isLocal) return item.id
      return item.serverAddress === this.serverAddress ? item.libraryItemId : null
    },
    canLink() {
      return !!this.$store.state.user.serverConnectionConfig && this.$store.state.networkConnected && !!this.serverItemId
    },
    mediaProgressList() {
      // Re-evaluated when progress changes
      return [this.$store.state.user.user?.mediaProgress, this.$store.state.globals.localMediaProgress]
    },
    /** This item is an audiobook and a linked ebook was read further than the audio was listened */
    handoff() {
      if (!this.selfHasAudio || this.selfHasEbook) return null
      const duration = this.libraryItem?.media?.duration || this.localItem?.media?.duration
      if (!duration) return null
      let best = null
      for (const edition of this.editions) {
        if (!edition.hasEbook) continue
        const progress = this.progressFor(edition.libraryItem, edition.localLibraryItem)
        const ebookProgress = progress?.ebookProgress || 0
        if (ebookProgress <= 0.005 || ebookProgress >= 0.995) continue
        if (!best || ebookProgress > best.ebookProgress) best = { edition, ebookProgress, lastUpdate: progress.lastUpdate || 0 }
      }
      if (!best) return null
      const ebookIds = [best.edition.libraryItem.isLocal ? best.edition.libraryItem.libraryItemId : best.edition.id, best.edition.localLibraryItem?.id].filter(Boolean)
      const audioIds = [this.serverItemId, this.localItem?.id].filter(Boolean)
      let map = null
      for (const e of ebookIds) {
        for (const a of audioIds) {
          map = loadSyncMap(e, a, duration)
          if (map.quality === 'chapters') break
        }
        if (map?.quality === 'chapters') break
      }
      if (!map) return null
      const time = Math.max(0, Math.min(duration - 5, map.ebookToAudio(best.ebookProgress)))
      const audioProgress = this.progressFor(this.libraryItem, this.localItem)
      const listened = audioProgress?.currentTime || 0
      // Only offer when reading is meaningfully ahead of listening and happened more recently
      if (time - listened < 120) return null
      if (audioProgress?.lastUpdate && best.lastUpdate && audioProgress.lastUpdate > best.lastUpdate) return null
      return { time, percent: Math.round(best.ebookProgress * 100) + '%' }
    }
  },
  methods: {
    itemHasAudioFn: itemHasAudio,
    itemHasEbookFn: itemHasEbook,
    async load() {
      this.editions = []
      if (!this.isBook) return
      const item = this.libraryItem
      const editions = await this.$store.dispatch('editions/findForItem', { libraryItem: item })
      if (this.libraryItem !== item) return
      this.editions = editions || []
    },
    titleOf(edition) {
      return getItemTitle(edition.libraryItem)
    },
    subtitleOf(edition) {
      const parts = []
      const authors = getAuthorNames(edition.libraryItem)
      if (authors.length) parts.push(authors.join(', '))
      const narrator = edition.libraryItem.media?.metadata?.narratorName
      if (edition.hasAudio && narrator) parts.push(this.$getString('LabelNarratedBy', [narrator]))
      return parts.join(' · ')
    },
    ebookFormatOf(edition) {
      const format = edition.libraryItem.media?.ebookFormat || edition.libraryItem.media?.ebookFile?.ebookFormat || edition.localLibraryItem?.media?.ebookFile?.ebookFormat
      return format ? format.toUpperCase() : null
    },
    progressFor(libraryItem, localLibraryItem) {
      // eslint-disable-next-line no-unused-expressions
      this.mediaProgressList
      const serverId = !libraryItem ? null : libraryItem.isLocal ? libraryItem.libraryItemId : libraryItem.id
      const local = localLibraryItem ? this.$store.getters['globals/getLocalMediaProgressById'](localLibraryItem.id) : null
      const server = serverId ? this.$store.getters['user/getUserMediaProgress'](serverId) : null
      if (local && server) return (local.lastUpdate || 0) > (server.lastUpdate || 0) ? local : server
      return local || server || null
    },
    progressOf(edition) {
      const progress = this.progressFor(edition.libraryItem, edition.localLibraryItem)
      if (!progress) return 0
      if (progress.isFinished) return 1
      return edition.hasAudio && !edition.hasEbook ? progress.progress || 0 : progress.ebookProgress || progress.progress || 0
    },
    openEdition(edition) {
      this.$router.push(`/item/${edition.id}`)
    },
    readAlong(edition) {
      const item = edition.localLibraryItem?.media?.ebookFile ? edition.localLibraryItem : edition.libraryItem
      this.$store.commit('showReader', { libraryItem: item, keepProgress: true })
    },
    listenAlong() {
      const item = this.localItem?.media?.ebookFile ? this.localItem : this.libraryItem
      this.$store.commit('showReader', { libraryItem: item, keepProgress: true, autoListen: true })
    },
    playFromReading() {
      if (!this.handoff) return
      const useLocal = this.localItem && !(this.$store.state.isCasting && this.serverItemId)
      const libraryItemId = useLocal ? this.localItem.id : this.serverItemId
      if (!libraryItemId) return
      this.$store.commit('setPlayerIsStartingPlayback', libraryItemId)
      this.$eventBus.$emit('play-item', { libraryItemId, serverLibraryItemId: this.serverItemId, startTime: this.handoff.time })
    },
    async confirmUnlink(edition) {
      const { value } = await Dialog.confirm({
        title: this.$strings.ButtonNotSameBook,
        message: this.$getString('MessageUnlinkEdition', [this.titleOf(edition)])
      })
      if (!value) return
      const self = { id: this.serverItemId || this.libraryItem.id }
      await this.$store.dispatch('editions/unlink', { itemA: { ...this.libraryItem, id: self.id }, itemB: { id: edition.id } })
      this.editions = this.editions.filter((e) => e.id !== edition.id)
    },
    openLinkSheet() {
      this.showLinkSheet = true
      this.linkQuery = ''
      this.linkResults = []
    },
    searchDebounced() {
      clearTimeout(this.searchTimeout)
      this.searchTimeout = setTimeout(this.search, 350)
    },
    async search() {
      const query = (this.linkQuery || '').trim()
      if (!query) {
        this.linkResults = []
        return
      }
      this.linkSearching = true
      const libraries = (this.$store.state.libraries.libraries || []).filter((l) => l.mediaType === 'book')
      const responses = await Promise.all(libraries.map((lib) => this.$nativeHttp.get(`/api/libraries/${lib.id}/search?q=${encodeURIComponent(query)}&limit=10`, { connectTimeout: 6000 }).catch(() => null)))
      if (query !== (this.linkQuery || '').trim()) return
      const linked = new Set(this.editions.map((e) => e.id))
      const results = []
      for (const res of responses) {
        for (const result of res?.book || []) {
          const item = result.libraryItem
          if (!item || item.id === this.serverItemId || linked.has(item.id)) continue
          results.push(item)
        }
      }
      this.linkResults = results
      this.linkSearching = false
    },
    async linkTo(item) {
      this.showLinkSheet = false
      await this.$hapticsImpact()
      const editions = await this.$store.dispatch('editions/link', { itemA: { ...this.libraryItem, id: this.serverItemId }, itemB: item })
      this.editions = editions || []
      this.$toast.success(this.$strings.ToastEditionLinked)
    }
  },
  mounted() {
    this.load()
  },
  beforeDestroy() {
    clearTimeout(this.searchTimeout)
  }
}
</script>

<style scoped>
.edition-chip {
  display: inline-flex;
  align-items: center;
  font-size: 0.7rem;
  line-height: 1;
  padding: 0.2rem 0.4rem;
  border-radius: 999px;
  background: rgb(var(--color-fg) / 0.1);
}
.edition-action {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-width: 3.5rem;
  height: 2.75rem;
  padding: 0 0.25rem;
  border-radius: 0.5rem;
  background: rgb(var(--color-fg) / 0.08);
  margin-left: 0.25rem;
}
</style>
