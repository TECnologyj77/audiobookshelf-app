<template>
  <div v-if="show" class="reader-root fixed inset-0 z-40 overflow-hidden select-none" :data-theme="ereaderTheme" :style="rootStyle">
    <div class="reader-body absolute left-0 right-0 bottom-0 flex" :class="bodyFlexClass" :style="{ top: topInset }">
      <!-- listening panel (split view: unfolded foldables, tablets, landscape) -->
      <readers-reader-audio-panel
        v-if="showSplitPanel"
        variant="panel"
        class="flex-none"
        :style="{ width: splitPanelWidth + 'px' }"
        :palette="palette"
        :companion="audioCompanion"
        :is-companion-session="isCompanionSession"
        :sync-map="syncMap"
        :follow-audio="ereaderSettings.followAudio"
        :follow-suspended="followSuspended"
        :listen-loading="startingListen"
        @listen="startListening"
        @play-from-page="playFromPage"
        @toggle-follow="toggleFollow"
        @jump-to-narration="jumpToNarration"
        @expand="expandPlayer"
        @close-split="setSplitView(false)"
      />

      <div class="reader-main relative flex-grow min-w-0 min-h-0" :class="showSplitPanel ? 'reader-main-split' : ''" :style="{ borderColor: palette.border }">
        <div ref="content" class="absolute inset-0">
          <component v-if="readerComponentName" ref="readerComponent" :is="readerComponentName" :url="ebookUrl" :library-item="selectedLibraryItem" :is-local="isLocal" :keep-progress="keepProgress" :showing-toolbar="showingToolbar" @gesture="onGesture" @key="onKeydown" @loaded="readerLoaded" @relocated="readerRelocated" @locations-ready="onLocationsReady" @hook:mounted="readerMounted" />
        </div>

        <!-- read-along: back to narration -->
        <transition name="reader-fade">
          <button v-if="showBackToNarration" type="button" class="absolute left-1/2 -translate-x-1/2 z-20 flex items-center rounded-full pl-3 pr-4 py-2 shadow-lg text-sm" :style="{ bottom: (isEpub ? 40 : 16) + 'px', backgroundColor: palette.accent, color: palette.onAccent }" @click.stop="jumpToNarration" @touchstart.stop @touchend.stop>
            <span class="material-symbols text-lg mr-1">graphic_eq</span>
            {{ $strings.ButtonBackToNarration }}
          </button>
        </transition>

        <!-- handoff: listened further than read -->
        <transition name="reader-fade">
          <div v-if="handoff" class="absolute left-3 right-3 z-20 rounded-xl shadow-xl p-3 flex items-center" :style="{ top: '36px', backgroundColor: palette.surface, color: palette.fg }" @click.stop @touchstart.stop @touchend.stop>
            <span class="material-symbols text-2xl mr-3" :style="{ color: palette.accent }">headphones</span>
            <div class="flex-grow min-w-0">
              <p class="text-sm font-semibold leading-tight">{{ $strings.HeaderPickUpWhereYouListened }}</p>
              <p class="text-xs truncate mt-0.5" :style="{ color: palette.muted }">{{ handoff.text }}</p>
            </div>
            <button type="button" class="text-sm font-semibold px-3 py-1.5 rounded-full ml-2" :style="{ backgroundColor: palette.accent, color: palette.onAccent }" @click="acceptHandoff">{{ $strings.ButtonJump }}</button>
            <button type="button" class="ml-1 p-1 flex" @click="handoff = null"><span class="material-symbols text-xl" :style="{ color: palette.muted }">close</span></button>
          </div>
        </transition>
      </div>

      <!-- listening dock (compact) -->
      <readers-reader-audio-panel
        v-if="showDock"
        ref="dock"
        variant="dock"
        class="flex-none"
        :palette="palette"
        :companion="audioCompanion"
        :is-companion-session="isCompanionSession"
        :sync-map="syncMap"
        :follow-audio="ereaderSettings.followAudio"
        :follow-suspended="followSuspended"
        :can-split="canSplit"
        @play-from-page="playFromPage"
        @toggle-follow="toggleFollow"
        @jump-to-narration="jumpToNarration"
        @expand="expandPlayer"
        @open-split="setSplitView(true)"
      />
    </div>

    <!-- top toolbar -->
    <transition name="reader-slide-top">
      <div v-if="showingToolbar" class="reader-toolbar absolute top-0 left-0 right-0 z-30 px-1" :style="{ paddingTop: toolbarTopPadding, backgroundColor: palette.surface, color: palette.fg }" @touchstart.stop @touchend.stop @mousedown.stop @mouseup.stop>
        <div class="flex items-center h-14">
          <button type="button" class="reader-icon-btn" :aria-label="$strings.ButtonClose" @click.stop="show = false">
            <span class="material-symbols text-3xl">chevron_left</span>
          </button>
          <div class="flex-grow min-w-0 px-1">
            <p class="text-base font-semibold truncate leading-tight">{{ title }}</p>
            <p v-if="authorName" class="text-xs truncate" :style="{ color: palette.muted }">{{ authorName }}</p>
          </div>
          <button v-if="audioCompanion || isSessionActive" type="button" class="reader-icon-btn" :class="{ 'reader-icon-btn-active': isCompanionSession }" :aria-label="$strings.ButtonListenAlong" @click.stop="clickListen">
            <span class="material-symbols text-2xl" :class="{ fill: isCompanionSession && playerIsPlaying }">{{ startingListen ? 'hourglass_top' : 'headphones' }}</span>
          </button>
          <button v-if="isEpub" type="button" class="reader-icon-btn" :aria-label="$strings.ButtonSearch" @click.stop="openSheet('search')">
            <span class="material-symbols text-2xl">search</span>
          </button>
          <button v-if="isComic || isEpub" type="button" class="reader-icon-btn" :aria-label="$strings.HeaderTableOfContents" @click.stop="clickTOCBtn">
            <span class="material-symbols text-2xl">toc</span>
          </button>
          <button v-if="isEpub || isPdf || isComic" type="button" class="reader-icon-btn" :aria-label="$strings.HeaderEreaderSettings" @click.stop="openSheet('settings')">
            <span class="material-symbols text-2xl">text_fields</span>
          </button>
          <button v-if="comicHasMetadata" type="button" class="reader-icon-btn" @click.stop="clickMetadataBtn">
            <span class="material-symbols text-2xl">info</span>
          </button>
        </div>
      </div>
    </transition>

    <!-- bottom controls: scrubber + quick actions -->
    <transition name="reader-slide-bottom">
      <div v-if="showingToolbar && isEpub" class="reader-bottom-controls absolute right-0 z-30 px-4 pt-3 pb-3" :style="{ bottom: bottomControlsOffset + 'px', left: bottomControlsLeft + 'px', backgroundColor: palette.surface, color: palette.fg }" @touchstart.stop @touchend.stop @mousedown.stop @mouseup.stop>
        <div class="flex items-baseline text-xs mb-1" :style="{ color: palette.muted }">
          <p class="truncate flex-grow" :style="{ color: palette.fg }">{{ scrubLabel }}</p>
          <p class="pl-2 tabular-nums">{{ scrubPercentText }}</p>
        </div>
        <div class="relative h-8 flex items-center">
          <div class="absolute left-0 right-0 h-1 rounded-full" :style="{ backgroundColor: palette.track }" />
          <div class="absolute left-0 h-1 rounded-full" :style="{ width: scrubDisplayValue * 100 + '%', backgroundColor: palette.accent }" />
          <div v-for="tick in chapterTicks" :key="tick.key" class="absolute w-px h-2.5" :style="{ left: tick.left, backgroundColor: palette.muted, opacity: 0.6 }" />
          <div v-if="audioMarker !== null" class="absolute -top-0.5 w-0 h-0 reader-audio-marker" :style="{ left: audioMarker * 100 + '%', borderTopColor: palette.accent }" />
          <input type="range" class="reader-scrubber absolute inset-0 w-full" min="0" max="1000" step="1" :value="Math.round(scrubDisplayValue * 1000)" :disabled="!locationsReady" :style="{ '--thumb': palette.accent }" @input="scrubInput" @change="scrubChange" />
        </div>
        <div class="flex items-center justify-between mt-1">
          <button type="button" class="reader-chip" :disabled="!chapterNav.prev" @click="goToChapter(chapterNav.prev && chapterNav.prev.href)">
            <span class="material-symbols text-lg">skip_previous</span>
          </button>
          <div class="flex items-center flex-wrap justify-center">
            <button v-if="syncMap && isCompanionSession" type="button" class="reader-chip" :class="{ 'reader-chip-on': ereaderSettings.followAudio }" @click="toggleFollow"><span class="material-symbols text-lg mr-1">graphic_eq</span>{{ $strings.LabelFollowAlong }}</button>
            <button v-if="syncMap && audioCompanion" type="button" class="reader-chip" @click="playFromPage"><span class="material-symbols text-lg mr-1">play_circle</span>{{ $strings.ButtonPlayFromHere }}</button>
            <button v-if="canSplit && (audioCompanion || isSessionActive)" type="button" class="reader-chip" :class="{ 'reader-chip-on': splitViewOn }" @click="setSplitView(!splitViewOn)"><span class="material-symbols text-lg mr-1">vertical_split</span>{{ $strings.LabelSplitView }}</button>
          </div>
          <button type="button" class="reader-chip" :disabled="!chapterNav.next" @click="goToChapter(chapterNav.next && chapterNav.next.href)">
            <span class="material-symbols text-lg">skip_next</span>
          </button>
        </div>
      </div>
    </transition>

    <!-- sheets -->
    <transition name="reader-fade">
      <div v-if="activeSheet" class="absolute inset-0 z-40 bg-black/40" @click.stop="closeSheet" @touchstart.stop @touchend.stop @mousedown.stop @mouseup.stop />
    </transition>
    <transition name="reader-slide-bottom">
      <div v-if="activeSheet" class="reader-sheet absolute left-0 right-0 bottom-0 z-50 rounded-t-2xl flex flex-col" :class="activeSheet === 'settings' ? 'reader-sheet-settings' : 'reader-sheet-tall'" :style="{ backgroundColor: palette.surface, color: palette.fg }" @click.stop @touchstart.stop @touchend.stop @mousedown.stop @mouseup.stop>
        <div class="flex-none flex items-center h-14 px-4">
          <h2 class="text-lg font-semibold flex-grow truncate">{{ sheetTitle }}</h2>
          <button type="button" class="reader-icon-btn" :aria-label="$strings.ButtonClose" @click="closeSheet"><span class="material-symbols">close</span></button>
        </div>

        <!-- table of contents -->
        <div v-if="activeSheet === 'toc'" ref="tocList" class="flex-grow overflow-y-auto px-2 pb-6">
          <button v-for="entry in tocEntries" :key="entry.key" type="button" class="w-full flex items-center text-left rounded-lg py-2.5 pr-3" :class="entry.isCurrent ? 'reader-toc-current' : ''" :style="{ paddingLeft: 12 + entry.depth * 16 + 'px', backgroundColor: entry.isCurrent ? palette.track : 'transparent' }" @click="goToChapter(entry.href)">
            <span class="flex-grow text-sm" :class="entry.depth ? '' : 'font-medium'">{{ entry.label }}</span>
            <span v-if="entry.percentage !== null" class="text-xs tabular-nums pl-3" :style="{ color: palette.muted }">{{ entry.percentage }}%</span>
          </button>
          <div v-if="!tocEntries.length" class="flex h-full items-center justify-center">
            <p class="text-lg">{{ $strings.MessageNoChapters }}</p>
          </div>
        </div>

        <!-- search -->
        <div v-else-if="activeSheet === 'search'" class="flex-grow flex flex-col min-h-0 px-4 pb-4">
          <form class="flex-none flex items-center rounded-full px-4 h-11 mb-3" :style="{ backgroundColor: palette.track }" @submit.prevent="runSearch">
            <span class="material-symbols mr-2" :style="{ color: palette.muted }">search</span>
            <input ref="searchInput" v-model="searchQuery" type="search" enterkeyhint="search" class="flex-grow bg-transparent outline-none text-base" :placeholder="$strings.PlaceholderSearchInBook" />
          </form>
          <div class="flex-grow overflow-y-auto">
            <div v-if="searching" class="py-8 flex justify-center"><ui-loading-indicator /></div>
            <p v-else-if="searchDone && !searchResults.length" class="text-center py-8" :style="{ color: palette.muted }">{{ $strings.MessageNoResults }}</p>
            <p v-else-if="searchResults.length" class="text-xs pb-2" :style="{ color: palette.muted }">{{ $getString('LabelSearchResultsCount', [searchResults.length]) }}</p>
            <button v-for="(result, index) in searchResults" :key="index" type="button" class="w-full text-left py-3 border-b" :style="{ borderColor: palette.border }" @click="goToSearchResult(result)">
              <p class="text-xs mb-1" :style="{ color: palette.accent }">{{ result.chapter }}</p>
              <p class="text-sm leading-snug" v-html="highlightExcerpt(result.excerpt)" />
            </button>
          </div>
        </div>

        <!-- reading settings -->
        <div v-else-if="activeSheet === 'settings'" class="flex-grow overflow-y-auto px-4 pb-8">
          <div class="flex justify-between mb-5">
            <button v-for="theme in themeItems" :key="theme.value" type="button" class="flex flex-col items-center flex-1" @click="setSetting('theme', theme.value)">
              <span class="reader-theme-swatch flex items-center justify-center text-lg font-serif" :class="{ 'reader-theme-swatch-on': ereaderSettings.theme === theme.value }" :style="{ backgroundColor: theme.palette.bg, color: theme.palette.fg, borderColor: ereaderSettings.theme === theme.value ? palette.accent : palette.border }">Aa</span>
              <span class="text-xs mt-1">{{ theme.text }}</span>
            </button>
          </div>

          <template v-if="isEpub">
            <div class="reader-setting-row">
              <p class="reader-setting-label">{{ $strings.LabelFontScale }}</p>
              <div class="flex items-center flex-grow justify-end">
                <button type="button" class="reader-step-btn" @click="stepSetting('fontScale', -10, 50, 300)"><span class="text-sm">A</span></button>
                <span class="w-14 text-center text-sm tabular-nums">{{ ereaderSettings.fontScale }}%</span>
                <button type="button" class="reader-step-btn" @click="stepSetting('fontScale', 10, 50, 300)"><span class="text-xl">A</span></button>
              </div>
            </div>
            <div class="reader-setting-row">
              <p class="reader-setting-label">{{ $strings.LabelFontFamily }}</p>
              <readers-reader-segmented :value="ereaderSettings.font" :items="fontItems" :palette="palette" @input="setSetting('font', $event)" />
            </div>
            <div class="reader-setting-row">
              <p class="reader-setting-label">{{ $strings.LabelLineSpacing }}</p>
              <div class="flex items-center flex-grow justify-end">
                <button type="button" class="reader-step-btn" @click="stepSetting('lineSpacing', -10, 100, 300)"><span class="material-symbols text-lg">density_small</span></button>
                <span class="w-14 text-center text-sm tabular-nums">{{ (ereaderSettings.lineSpacing / 100).toFixed(1) }}</span>
                <button type="button" class="reader-step-btn" @click="stepSetting('lineSpacing', 10, 100, 300)"><span class="material-symbols text-lg">density_large</span></button>
              </div>
            </div>
            <div class="reader-setting-row">
              <p class="reader-setting-label">{{ $strings.LabelMargins }}</p>
              <readers-reader-segmented :value="ereaderSettings.margins" :items="marginItems" :palette="palette" @input="setSetting('margins', $event)" />
            </div>
            <div class="reader-setting-row">
              <p class="reader-setting-label">{{ $strings.LabelTextAlignment }}</p>
              <readers-reader-segmented :value="ereaderSettings.textAlign" :items="alignItems" :palette="palette" @input="setSetting('textAlign', $event)" />
            </div>
            <div class="reader-setting-row">
              <p class="reader-setting-label">{{ $strings.LabelFontBoldness }}</p>
              <div class="flex items-center flex-grow justify-end">
                <button type="button" class="reader-step-btn" @click="stepSetting('textStroke', -10, 0, 300)"><span class="material-symbols text-lg">remove</span></button>
                <span class="w-14 text-center text-sm tabular-nums">{{ ereaderSettings.textStroke }}</span>
                <button type="button" class="reader-step-btn" @click="stepSetting('textStroke', 10, 0, 300)"><span class="material-symbols text-lg">add</span></button>
              </div>
            </div>
          </template>

          <p class="reader-setting-section">{{ $strings.HeaderPageTurning }}</p>
          <div class="grid gap-2 mb-5" :class="isEpub ? 'grid-cols-5' : 'grid-cols-4'">
            <button v-for="item in pageTurnItems" :key="item.value" type="button" class="flex flex-col items-center rounded-xl py-2 border" :style="{ borderColor: ereaderSettings.pageTurn === item.value ? palette.accent : palette.border, backgroundColor: ereaderSettings.pageTurn === item.value ? palette.track : 'transparent' }" @click="setSetting('pageTurn', item.value)">
              <span class="material-symbols text-2xl">{{ item.icon }}</span>
              <span class="text-[11px] mt-1">{{ item.text }}</span>
            </button>
          </div>
          <div v-if="isEpub || isPdf || isComic" class="reader-setting-row">
            <p class="reader-setting-label">{{ $strings.LabelLayout }}</p>
            <readers-reader-segmented :value="ereaderSettings.spread" :items="spreadItems" :palette="palette" @input="setSetting('spread', $event)" />
          </div>
          <div v-if="isEpub" class="reader-setting-row">
            <p class="reader-setting-label">{{ $strings.LabelTapToTurn }}</p>
            <ui-toggle-switch :value="ereaderSettings.tapZones" @input="setSetting('tapZones', $event)" />
          </div>
          <div class="reader-setting-row">
            <p class="reader-setting-label">{{ $strings.LabelNavigateWithVolume }}</p>
            <readers-reader-segmented :value="ereaderSettings.navigateWithVolume" :items="navigateWithVolumeItems" :palette="palette" @input="setSetting('navigateWithVolume', $event)" />
          </div>
          <div class="reader-setting-row">
            <p class="reader-setting-label">{{ $strings.LabelNavigateWithVolumeWhilePlaying }}</p>
            <ui-toggle-switch :value="ereaderSettings.navigateWithVolumeWhilePlaying" @input="setSetting('navigateWithVolumeWhilePlaying', $event)" />
          </div>
          <div class="reader-setting-row">
            <p class="reader-setting-label">{{ $strings.LabelKeepScreenAwake }}</p>
            <ui-toggle-switch :value="ereaderSettings.keepScreenAwake" @input="setSetting('keepScreenAwake', $event)" />
          </div>

          <template v-if="isEpub">
            <p class="reader-setting-section">{{ $strings.HeaderReadAlong }}</p>
            <div class="reader-setting-row">
              <p class="reader-setting-label">{{ $strings.LabelFollowAlong }}</p>
              <ui-toggle-switch :value="ereaderSettings.followAudio" @input="setSetting('followAudio', $event)" />
            </div>
            <div class="reader-setting-row">
              <p class="reader-setting-label">{{ $strings.LabelSplitViewWhenWide }}</p>
              <ui-toggle-switch :value="ereaderSettings.splitView" @input="setSetting('splitView', $event)" />
            </div>
            <p class="text-xs leading-snug" :style="{ color: palette.muted }">{{ $strings.MessageReadAlongInfo }}</p>
          </template>
        </div>
      </div>
    </transition>
  </div>
</template>

<script>
import { Capacitor } from '@capacitor/core'
import { Dialog } from '@capacitor/dialog'
import { VolumeButtons } from '@capacitor-community/volume-buttons'
import { KeepAwake } from '@capacitor-community/keep-awake'
import { AbsAudioPlayer } from '@/plugins/capacitor'
import { READER_PALETTES } from '@/components/readers/EpubReader.vue'
import { buildSyncMap, saveSyncAnchors } from '@/utils/readAlong'
import { itemHasAudio, getAuthorNames } from '@/utils/editions'

// Accents are the app's brass (--color-brass)
const UI_PALETTES = {
  light: { surface: '#f7f7f7', track: 'rgba(0,0,0,0.08)', border: 'rgba(0,0,0,0.12)', accent: '#846220', onAccent: '#ffffff' },
  sepia: { surface: '#ede3cc', track: 'rgba(91,70,54,0.12)', border: 'rgba(91,70,54,0.2)', accent: '#9c5b2e', onAccent: '#fff8ee' },
  dark: { surface: '#2e2e2e', track: 'rgba(255,255,255,0.1)', border: 'rgba(255,255,255,0.12)', accent: '#d4af6a', onAccent: '#241f1a' },
  black: { surface: '#141414', track: 'rgba(255,255,255,0.1)', border: 'rgba(255,255,255,0.12)', accent: '#d4af6a', onAccent: '#241f1a' }
}

const DEFAULT_SETTINGS = {
  theme: 'dark',
  font: 'serif',
  fontScale: 100,
  lineSpacing: 115,
  spread: 'auto',
  textStroke: 0,
  margins: 'normal',
  textAlign: 'publisher',
  pageTurn: 'curl',
  tapZones: true,
  navigateWithVolume: 'enabled',
  navigateWithVolumeWhilePlaying: false,
  keepScreenAwake: false,
  followAudio: true,
  splitView: true
}

export default {
  data() {
    return {
      gesture: null,
      lastTouchTime: 0,
      showingToolbar: false,
      activeSheet: null,
      comicHasMetadata: false,
      chapters: [],
      isInittingWatchVolume: false,
      ereaderSettings: { ...DEFAULT_SETTINGS },
      // reading position (epub)
      position: { startPercentage: null, endPercentage: null, chapter: '' },
      locationsReady: false,
      chapterPositions: [],
      scrubbing: false,
      scrubValue: 0,
      // search
      searchQuery: '',
      searchResults: [],
      searching: false,
      searchDone: false,
      // listening
      audioCompanion: null,
      audioCompanionItem: null,
      syncMap: null,
      followSuspended: false,
      lastFollowJump: 0,
      startingListen: false,
      handoff: null,
      handoffChecked: false,
      windowWidth: window.innerWidth,
      windowHeight: window.innerHeight,
      foldHingeX: null,
      splitViewOn: false,
      pendingAutoListen: false
    }
  },
  watch: {
    show: {
      handler(newVal) {
        if (newVal) {
          this.resetSession()
          this.pendingAutoListen = !!this.$store.state.ereaderAutoListen
          this.registerListeners()
          this.hideToolbar()
          this.findAudioCompanion()
        } else {
          this.unregisterListeners()
          this.$showHideStatusBar(true)
        }
      }
    },
    isPlayerOpen(newVal, oldVal) {
      // Closed player
      if (!newVal && oldVal) {
        this.initWatchVolume()
      }
    },
    playbackSession() {
      this.buildSyncMap()
    },
    playerCurrentTime(time) {
      this.followNarration(time)
    },
    canSplit(val) {
      if (val && this.ereaderSettings.splitView && this.isCompanionSession) this.splitViewOn = true
    },
    isCompanionSession(val) {
      if (val && this.canSplit && this.ereaderSettings.splitView) this.splitViewOn = true
    }
  },
  computed: {
    show: {
      get() {
        return this.$store.state.showReader
      },
      set(val) {
        this.$store.commit('setShowReader', val)
      }
    },
    isIos() {
      return this.$platform === 'ios'
    },
    title() {
      return this.mediaMetadata.title || 'No Title'
    },
    authorName() {
      return getAuthorNames(this.selectedLibraryItem).join(', ')
    },
    selectedLibraryItem() {
      return this.$store.state.selectedLibraryItem
    },
    media() {
      return this.selectedLibraryItem?.media || null
    },
    mediaMetadata() {
      return this.media?.metadata || {}
    },
    ereaderTheme() {
      if (this.isEpub) return this.ereaderSettings.theme === 'sepia' ? 'light' : this.ereaderSettings.theme
      return document.documentElement.dataset.theme || 'dark'
    },
    paletteKey() {
      if (this.isEpub) return this.ereaderSettings.theme
      const appTheme = document.documentElement.dataset.theme || 'dark'
      return READER_PALETTES[appTheme] ? appTheme : 'dark'
    },
    palette() {
      return { ...READER_PALETTES[this.paletteKey], ...UI_PALETTES[this.paletteKey] }
    },
    rootStyle() {
      return { backgroundColor: this.palette.bg, color: this.palette.fg }
    },
    topInset() {
      return this.isIos ? 'env(safe-area-inset-top)' : '24px'
    },
    toolbarTopPadding() {
      return this.isIos ? 'env(safe-area-inset-top)' : '24px'
    },
    bodyFlexClass() {
      if (this.showSplitPanel) return 'flex-row'
      return 'flex-col'
    },
    // Split view: listening panel + book side by side
    canSplit() {
      return this.windowWidth >= 700 && this.windowWidth > this.windowHeight * 0.75
    },
    showSplitPanel() {
      return this.canSplit && this.splitViewOn && (this.audioCompanion || this.isSessionActive)
    },
    splitPanelWidth() {
      // On a foldable, put the hinge between the listening panel and the book
      if (this.foldHingeX && this.foldHingeX > 260 && this.foldHingeX < this.windowWidth - 300) return Math.round(this.foldHingeX)
      return Math.round(Math.min(420, Math.max(300, this.windowWidth * 0.38)))
    },
    showDock() {
      return this.isSessionActive && !this.showSplitPanel
    },
    bottomControlsOffset() {
      return this.showDock ? 64 : 0
    },
    bottomControlsLeft() {
      return this.showSplitPanel ? this.splitPanelWidth : 0
    },
    spreadItems() {
      return [
        { text: this.$strings.LabelLayoutSinglePage, value: 'none' },
        { text: this.$strings.LabelLayoutAuto, value: 'auto' },
        { text: this.$strings.LabelLayoutTwoPages, value: 'both' }
      ]
    },
    navigateWithVolumeItems() {
      return [
        { text: this.$strings.LabelOn, value: 'enabled' },
        { text: this.$strings.LabelNavigateWithVolumeMirrored, value: 'mirrored' },
        { text: this.$strings.LabelOff, value: 'none' }
      ]
    },
    themeItems() {
      return [
        { text: this.$strings.LabelThemeLight, value: 'light', palette: READER_PALETTES.light },
        { text: this.$strings.LabelThemeSepia, value: 'sepia', palette: READER_PALETTES.sepia },
        { text: this.$strings.LabelThemeDark, value: 'dark', palette: READER_PALETTES.dark },
        { text: this.$strings.LabelThemeBlack, value: 'black', palette: READER_PALETTES.black }
      ]
    },
    fontItems() {
      return [
        { text: this.$strings.LabelFontFamilySerif, value: 'serif' },
        { text: this.$strings.LabelFontFamilySans, value: 'sans-serif' },
        { text: this.$strings.LabelFontFamilyPublisher, value: 'publisher' }
      ]
    },
    marginItems() {
      return [
        { text: this.$strings.LabelMarginsNarrow, value: 'narrow' },
        { text: this.$strings.LabelMarginsNormal, value: 'normal' },
        { text: this.$strings.LabelMarginsWide, value: 'wide' }
      ]
    },
    alignItems() {
      return [
        { text: this.$strings.LabelFontFamilyPublisher, value: 'publisher' },
        { icon: 'format_align_justify', value: 'justify' },
        { icon: 'format_align_left', value: 'left' }
      ]
    },
    pageTurnItems() {
      return [
        { text: this.$strings.LabelPageTurnCurl, value: 'curl', icon: 'auto_stories' },
        { text: this.$strings.LabelPageTurnSlide, value: 'slide', icon: 'swipe_left' },
        { text: this.$strings.LabelPageTurnFade, value: 'fade', icon: 'gradient' },
        { text: this.$strings.LabelPageTurnNone, value: 'none', icon: 'crop_portrait' },
        { text: this.$strings.LabelPageTurnScroll, value: 'scroll', icon: 'swipe_vertical' }
      ].filter((item) => this.isEpub || item.value !== 'scroll')
    },
    sheetTitle() {
      if (this.activeSheet === 'toc') return this.$strings.HeaderTableOfContents
      if (this.activeSheet === 'search') return this.$strings.HeaderSearchInBook
      if (this.activeSheet === 'settings') return this.$strings.HeaderEreaderSettings
      return ''
    },
    readerComponentName() {
      if (this.ebookType === 'epub') return 'readers-epub-reader'
      else if (this.ebookType === 'mobi') return 'readers-mobi-reader'
      else if (this.ebookType === 'comic') return 'readers-comic-reader'
      else if (this.ebookType === 'pdf') return 'readers-pdf-reader'
      return null
    },
    ebookFile() {
      if (!this.media) return null
      // ebook file id is passed when reading a supplementary ebook
      if (this.ebookFileId) {
        return this.selectedLibraryItem.libraryFiles.find((lf) => lf.ino === this.ebookFileId)
      }
      return this.media.ebookFile
    },
    ebookFormat() {
      if (!this.ebookFile) return null
      // Use file extension for supplementary ebook
      if (!this.ebookFile.ebookFormat) {
        return this.ebookFile.metadata.ext.toLowerCase().slice(1)
      }
      return this.ebookFile.ebookFormat
    },
    ebookType() {
      if (this.isMobi) return 'mobi'
      else if (this.isEpub) return 'epub'
      else if (this.isPdf) return 'pdf'
      else if (this.isComic) return 'comic'
      return null
    },
    isEpub() {
      return this.ebookFormat == 'epub'
    },
    isMobi() {
      return this.ebookFormat == 'mobi' || this.ebookFormat == 'azw3'
    },
    isPdf() {
      return this.ebookFormat == 'pdf'
    },
    isComic() {
      return this.ebookFormat == 'cbz' || this.ebookFormat == 'cbr'
    },
    isLocal() {
      return !!this.ebookFile?.isLocal || !!this.ebookFile?.localFileId
    },
    localContentUrl() {
      return this.ebookFile?.contentUrl
    },
    ebookUrl() {
      if (!this.ebookFile) return null
      if (this.localContentUrl) {
        return Capacitor.convertFileSrc(this.localContentUrl)
      }

      if (this.ebookFileId) {
        return `/api/items/${this.selectedLibraryItem.id}/ebook/${this.ebookFileId}`
      }
      return `/api/items/${this.selectedLibraryItem.id}/ebook`
    },
    isPlayerOpen() {
      return this.$store.getters['getIsPlayerOpen']
    },
    keepProgress() {
      return this.$store.state.ereaderKeepProgress
    },
    ebookFileId() {
      return this.$store.state.ereaderFileId
    },
    serverAddress() {
      return this.$store.getters['user/getServerAddress']
    },
    /** server id of the ebook item being read */
    ebookServerItemId() {
      const item = this.selectedLibraryItem
      if (!item) return null
      if (!item.isLocal) return item.id
      return item.libraryItemId && item.serverAddress === this.serverAddress ? item.libraryItemId : null
    },
    //
    // Listening
    //
    playbackSession() {
      return this.$store.state.currentPlaybackSession
    },
    isSessionActive() {
      return !!this.playbackSession && this.playbackSession.mediaType !== 'podcast'
    },
    playerIsPlaying() {
      return this.$store.state.playerIsPlaying
    },
    playerCurrentTime() {
      return this.$store.state.playerCurrentTime
    },
    /** The playing audiobook is the linked edition (or this same item) */
    isCompanionSession() {
      const session = this.playbackSession
      const companion = this.audioCompanion
      if (!session || !companion) return false
      const ids = [companion.serverId, companion.localId].filter(Boolean)
      return ids.includes(session.libraryItemId) || ids.includes(session.localLibraryItem?.id) || (!!session.localLibraryItem?.libraryItemId && ids.includes(session.localLibraryItem.libraryItemId))
    },
    showBackToNarration() {
      return this.isEpub && this.ereaderSettings.followAudio && this.followSuspended && this.isCompanionSession && !!this.syncMap && !this.activeSheet
    },
    audioMarker() {
      if (!this.syncMap || !this.isCompanionSession) return null
      return Math.min(1, Math.max(0, this.syncMap.audioToEbook(this.playerCurrentTime)))
    },
    //
    // Scrubber
    //
    currentPercentage() {
      return this.position.endPercentage ?? this.position.startPercentage ?? 0
    },
    scrubDisplayValue() {
      return this.scrubbing ? this.scrubValue : this.currentPercentage || 0
    },
    scrubLabel() {
      if (!this.scrubbing) return this.position.chapter || this.title
      return this.chapterAtPercentage(this.scrubValue)?.label || this.title
    },
    scrubPercentText() {
      if (!this.locationsReady) return this.$strings.MessageCalculatingPages
      return Math.round(this.scrubDisplayValue * 100) + '%'
    },
    chapterTicks() {
      const seen = new Set()
      return this.chapterPositions
        .filter((c) => c.depth === 0 && c.percentage > 0.005 && c.percentage < 0.995)
        .filter((c) => {
          const k = Math.round(c.percentage * 200)
          if (seen.has(k)) return false
          seen.add(k)
          return true
        })
        .map((c, i) => ({ key: i, left: c.percentage * 100 + '%' }))
    },
    currentChapterIndex() {
      const p = this.position.startPercentage
      if (p === null || p === undefined) return -1
      let idx = -1
      this.chapterPositions.forEach((c, i) => {
        if (c.percentage <= p + 0.0001) idx = i
      })
      return idx
    },
    chapterNav() {
      const list = this.chapterPositions
      const i = this.currentChapterIndex
      return {
        prev: i > 0 ? list[i - 1] : i === 0 ? list[0] : null,
        next: i + 1 < list.length ? list[i + 1] : null
      }
    },
    tocEntries() {
      const positions = this.chapterPositions
      const flat = []
      const walk = (items, depth) => {
        ;(items || []).forEach((item) => {
          flat.push({ key: `${item.id || item.href}-${flat.length}`, label: (item.label || '').trim(), href: item.href, depth })
          if (item.subitems?.length) walk(item.subitems, depth + 1)
        })
      }
      walk(this.chapters, 0)
      const current = this.currentChapterIndex >= 0 ? positions[this.currentChapterIndex] : null
      return flat.map((entry) => {
        const pos = positions.find((p) => p.href === entry.href)
        return {
          ...entry,
          percentage: pos ? Math.round(pos.percentage * 100) : null,
          isCurrent: !!current && current.href === entry.href
        }
      })
    }
  },
  methods: {
    resetSession() {
      this.comicHasMetadata = false
      this.activeSheet = null
      this.position = { startPercentage: null, endPercentage: null, chapter: '' }
      this.locationsReady = false
      this.chapterPositions = []
      this.searchQuery = ''
      this.searchResults = []
      this.searchDone = false
      this.audioCompanion = null
      this.audioCompanionItem = null
      this.syncMap = null
      this.followSuspended = false
      this.handoff = null
      this.handoffChecked = false
      this.splitViewOn = false
    },
    //
    // Settings
    //
    setSetting(key, value) {
      this.ereaderSettings = { ...this.ereaderSettings, [key]: value }
      this.settingsUpdated()
    },
    stepSetting(key, delta, min, max) {
      const value = Math.min(max, Math.max(min, Number(this.ereaderSettings[key] || 0) + delta))
      this.setSetting(key, value)
    },
    settingsUpdated() {
      // PDFs and comics follow the app theme, ebooks have their own
      this.$refs.readerComponent?.updateSettings?.({ ...this.ereaderSettings, theme: this.paletteKey })
      localStorage.setItem('ereaderSettings', JSON.stringify(this.ereaderSettings))

      this.initWatchVolume()
      this.initKeepScreenAwake()
    },
    loadEreaderSettings() {
      try {
        const settings = localStorage.getItem('ereaderSettings')
        if (settings) {
          const saved = JSON.parse(settings)
          const merged = { ...DEFAULT_SETTINGS }
          for (const key in merged) {
            if (saved[key] !== undefined) merged[key] = saved[key]
          }
          this.ereaderSettings = merged
        }
      } catch (error) {
        console.error('Failed to load ereader settings', error)
      }
      this.settingsUpdated()
    },
    //
    // Reader events
    //
    readerMounted() {
      this.loadEreaderSettings()
    },
    readerLoaded(data) {
      if (this.isComic) {
        this.comicHasMetadata = data.hasMetadata
      }
      if (this.isEpub) {
        this.chapters = data?.chapters || this.$refs.readerComponent?.chapters || []
      }
    },
    readerRelocated(data) {
      this.position = { ...data }
      if (this.syncMap && !this.handoffChecked) this.checkHandoff()
    },
    goToChapter(href) {
      if (!href) return
      this.closeSheet()
      this.suspendFollow()
      this.$refs.readerComponent?.goToChapter(href)
    },
    clickMetadataBtn() {
      this.$refs.readerComponent?.clickShowInfoMenu()
    },
    clickTOCBtn() {
      this.hideToolbar()
      if (this.isComic) {
        this.$refs.readerComponent?.clickShowPageMenu?.()
      } else {
        this.chapters = this.$refs.readerComponent?.chapters || []
        this.openSheet('toc')
        this.$nextTick(() => {
          const current = this.$refs.tocList?.querySelector('.reader-toc-current')
          if (current) current.scrollIntoView({ block: 'center' })
        })
      }
    },
    openSheet(name) {
      this.activeSheet = name
      this.showingToolbar = false
      if (name === 'search') {
        this.$nextTick(() => this.$refs.searchInput?.focus())
      }
    },
    closeSheet() {
      this.activeSheet = null
    },
    //
    // Scrubber
    //
    chapterAtPercentage(p) {
      let found = null
      for (const c of this.chapterPositions) {
        if (c.percentage <= p + 0.0001) found = c
        else break
      }
      return found
    },
    scrubInput(e) {
      this.scrubbing = true
      this.scrubValue = Number(e.target.value) / 1000
    },
    scrubChange(e) {
      const p = Number(e.target.value) / 1000
      this.scrubValue = p
      this.suspendFollow()
      Promise.resolve(this.$refs.readerComponent?.goToPercentage?.(p)).finally(() => {
        this.scrubbing = false
      })
    },
    //
    // Search
    //
    async runSearch() {
      const q = this.searchQuery.trim()
      if (q.length < 2 || this.searching) return
      this.$refs.searchInput?.blur()
      this.searching = true
      this.searchResults = []
      try {
        this.searchResults = (await this.$refs.readerComponent?.search?.(q)) || []
      } finally {
        this.searching = false
        this.searchDone = true
      }
    },
    highlightExcerpt(excerpt) {
      const escape = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
      const safe = escape(excerpt)
      const q = escape(this.searchQuery.trim())
      if (!q) return safe
      const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
      return safe.replace(re, (m) => `<mark class="reader-mark">${m}</mark>`)
    },
    goToSearchResult(result) {
      this.closeSheet()
      this.suspendFollow()
      this.$refs.readerComponent?.goToCfi?.(result.cfi)
    },
    //
    // Navigation
    //
    next() {
      this.$refs.readerComponent?.next?.()
    },
    prev() {
      this.$refs.readerComponent?.prev?.()
    },
    userNext() {
      this.suspendFollow()
      this.next()
    },
    userPrev() {
      this.suspendFollow()
      this.prev()
    },
    readerIsRtl() {
      return !!this.$refs.readerComponent?.isRtl
    },
    //
    // Gestures: one controller for every reader type.
    // Events are normalized to { type: start|move|end|cancel, x, y, id } in viewport coordinates.
    //
    onGesture(evt) {
      if (this.activeSheet) return
      const now = Date.now()
      if (evt.id === 'mouse' && now - this.lastTouchTime < 800) return
      if (evt.id !== 'mouse') this.lastTouchTime = now
      const reader = this.$refs.readerComponent
      const rtl = !!reader?.isRtl

      if (evt.type === 'start') {
        if (this.gesture && this.gesture.state === 'dragging') return
        this.gesture = { id: evt.id, x0: evt.x, y0: evt.y, t0: now, state: 'pending', onLink: evt.onLink, hasSelection: evt.hasSelection }
        return
      }
      const g = this.gesture
      if (!g || g.id !== evt.id) return
      const dx = evt.x - g.x0
      const dy = evt.y - g.y0

      if (evt.type === 'move') {
        if (g.state === 'pending') {
          if (evt.hasSelection || g.hasSelection) {
            g.state = 'ignored'
            return
          }
          if (Math.abs(dx) > 12 && Math.abs(dx) >= Math.abs(dy)) {
            const direction = dx < 0 !== rtl ? 'next' : 'prev'
            if (reader?.beginDrag && reader.beginDrag(direction, { x: g.x0, y: g.y0 })) {
              g.state = 'dragging'
              this.hideToolbar()
              this.suspendFollow()
              reader.updateDrag({ x: evt.x, y: evt.y })
            } else {
              g.state = 'swipe'
            }
          } else if (Math.abs(dy) > 24) {
            g.state = 'vertical'
          }
        } else if (g.state === 'dragging') {
          reader?.updateDrag({ x: evt.x, y: evt.y })
        }
        return
      }

      // end / cancel
      this.gesture = null
      if (g.state === 'dragging') {
        reader?.endDrag()
        return
      }
      if (evt.type === 'cancel') return
      const dt = now - g.t0
      const dist = Math.hypot(dx, dy)
      if (g.state === 'pending' && dt < 500 && dist < 14) {
        if (g.onLink || g.hasSelection || evt.hasSelection) return
        this.handleTap(evt.x)
        return
      }
      if (g.state === 'swipe' && Math.abs(dx) > 50 && dt < 700) {
        this.hideToolbar()
        if (dx < 0 !== rtl) this.userNext()
        else this.userPrev()
      }
    },
    handleTap(x) {
      if (this.showingToolbar) {
        this.hideToolbar()
        return
      }
      const rect = this.$refs.content?.getBoundingClientRect()
      const isScroll = this.isEpub && this.ereaderSettings.pageTurn === 'scroll'
      const zones = this.ereaderSettings.tapZones || !this.isEpub
      if (!rect || !zones || isScroll || this.isMobi) {
        this.toggleToolbar()
        return
      }
      const rel = (x - rect.left) / rect.width
      const rtl = !!this.$refs.readerComponent?.isRtl
      if (rel < 0.28) rtl ? this.userNext() : this.userPrev()
      else if (rel > 0.72) rtl ? this.userPrev() : this.userNext()
      else this.toggleToolbar()
    },
    contentTouchEvent(e) {
      const typeMap = { touchstart: 'start', touchmove: 'move', touchend: 'end', touchcancel: 'cancel' }
      const point = e.type === 'touchstart' || e.type === 'touchmove' ? e.touches[0] : e.changedTouches[0]
      if (!point) return
      const target = e.target
      this.onGesture({ type: typeMap[e.type], x: point.clientX, y: point.clientY, id: point.identifier, onLink: !!target?.closest?.('a[href], button, input, select'), hasSelection: false })
    },
    contentMouseEvent(e) {
      if (e.type === 'mousedown') this._mouseDown = true
      if (!this._mouseDown) return
      if (e.type === 'mouseup') this._mouseDown = false
      const typeMap = { mousedown: 'start', mousemove: 'move', mouseup: 'end' }
      this.onGesture({ type: typeMap[e.type], x: e.clientX, y: e.clientY, id: 'mouse', onLink: !!e.target?.closest?.('a[href], button, input, select'), hasSelection: false })
    },
    onKeydown(e) {
      if (!this.show || this.activeSheet) return
      const target = e.target
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
        this.readerIsRtl() ? this.userPrev() : this.userNext()
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        this.readerIsRtl() ? this.userNext() : this.userPrev()
      } else if (e.key === 'Escape') {
        this.show = false
      }
    },
    showToolbar() {
      this.showingToolbar = true
      this.$showHideStatusBar(true)
    },
    hideToolbar() {
      this.showingToolbar = false
      this.$showHideStatusBar(false)
    },
    toggleToolbar() {
      if (this.showingToolbar) this.hideToolbar()
      else this.showToolbar()
    },
    closeEvt() {
      // Android back button: close the open sheet first
      if (this.activeSheet) {
        this.closeSheet()
        return
      }
      this.show = false
    },
    //
    // Listening along
    //
    async findAudioCompanion() {
      const item = this.selectedLibraryItem
      if (!item || item.mediaType === 'podcast') return
      // Same library item has audio: read and listen to one item
      const localItem = item.isLocal ? item : item.localLibraryItem
      if (itemHasAudio(item) || itemHasAudio(localItem)) {
        this.setAudioCompanion(item.isLocal ? null : item, localItem || null)
        return
      }
      const editions = await this.$store.dispatch('editions/findForItem', { libraryItem: item })
      if (this.selectedLibraryItem !== item) return
      const audioEdition = editions.find((e) => e.hasAudio)
      if (audioEdition) {
        const serverItem = audioEdition.libraryItem.isLocal ? null : audioEdition.libraryItem
        this.setAudioCompanion(serverItem, audioEdition.localLibraryItem)
      }
    },
    setAudioCompanion(serverItem, localItem) {
      const base = serverItem || localItem
      this.audioCompanion = {
        serverId: serverItem?.id || (localItem?.serverAddress === this.serverAddress ? localItem?.libraryItemId : null) || null,
        localId: localItem?.id || null,
        title: base?.media?.metadata?.title || '',
        libraryItem: base
      }
      this.audioCompanionItem = base
      this.buildSyncMap()
    },
    async audioChaptersAndDuration() {
      if (this.isCompanionSession && this.playbackSession) {
        return { chapters: this.playbackSession.chapters || [], duration: this.playbackSession.duration }
      }
      let item = this.audioCompanionItem
      if (!item) return null
      if (!item.media?.chapters && !item.isLocal && this.audioCompanion?.serverId) {
        item = await this.$nativeHttp.get(`/api/items/${this.audioCompanion.serverId}?expanded=1`, { connectTimeout: 6000 }).catch(() => null)
        if (item) this.audioCompanionItem = item
      }
      if (!item?.media) return null
      return { chapters: item.media.chapters || [], duration: item.media.duration }
    },
    onLocationsReady() {
      const reader = this.$refs.readerComponent
      this.chapterPositions = reader?.getChapterPositions?.() || []
      this.locationsReady = !!reader?.locationsReady
      this.buildSyncMap()
    },
    async buildSyncMap() {
      if (!this.isEpub || !this.audioCompanion || !this.locationsReady) return
      const positions = this.chapterPositions
      const audio = await this.audioChaptersAndDuration()
      if (!audio?.duration) return
      this.syncMap = buildSyncMap({ audioChapters: audio.chapters, ebookChapters: positions, duration: audio.duration })
      const ebookId = this.ebookServerItemId || this.selectedLibraryItem?.id
      const audioId = this.audioCompanion.serverId || this.audioCompanion.localId
      if (ebookId && audioId && ebookId !== audioId) saveSyncAnchors(ebookId, audioId, this.syncMap.anchors)
      if (this.pendingAutoListen) {
        // Opened with "Read & listen": start the narration at this page
        this.pendingAutoListen = false
        if (!this.isCompanionSession) {
          this.startListening(true)
          return
        }
      }
      this.checkHandoff()
    },
    audioProgress() {
      const c = this.audioCompanion
      if (!c) return null
      if (c.serverId) {
        const p = this.$store.getters['user/getUserMediaProgress'](c.serverId)
        if (p) return p
      }
      if (c.localId) return this.$store.getters['globals/getLocalMediaProgressById'](c.localId)
      return null
    },
    ebookProgress() {
      const item = this.selectedLibraryItem
      if (!item) return null
      if (item.isLocal) return this.$store.getters['globals/getLocalMediaProgressById'](item.id)
      return this.$store.getters['user/getUserMediaProgress'](item.id) || (item.localLibraryItem ? this.$store.getters['globals/getLocalMediaProgressById'](item.localLibraryItem.id) : null)
    },
    /** Listened further (and more recently) than read: offer to jump there */
    checkHandoff() {
      if (this.handoffChecked || !this.syncMap || !this.keepProgress) return
      if (this.position.startPercentage === null) return
      this.handoffChecked = true
      if (this.isCompanionSession && this.playerIsPlaying) {
        // Already listening: follow along takes care of it
        if (this.ereaderSettings.followAudio) this.jumpToNarration()
        return
      }
      const audio = this.audioProgress()
      if (!audio || !audio.currentTime || audio.isFinished) return
      const ebook = this.ebookProgress()
      const sameItem = this.audioCompanion?.serverId && this.audioCompanion.serverId === this.ebookServerItemId
      const audioIsNewer = sameItem || !ebook?.lastUpdate || (audio.lastUpdate || 0) > (ebook.lastUpdate || 0)
      if (!audioIsNewer) return
      const target = this.syncMap.audioToEbook(audio.currentTime)
      const current = this.position.startPercentage || 0
      if (Math.abs(target - current) < 0.015) return
      if (sameItem && target < current) return
      const chapter = this.chapterAtPercentage(target)?.label
      this.handoff = {
        percentage: target,
        text: [chapter, `${Math.round(target * 100)}%`, this.$secondsToTimestamp ? this.$secondsToTimestamp(audio.currentTime) : ''].filter(Boolean).join(' · ')
      }
      setTimeout(() => {
        if (this.handoff && this.handoff.percentage === target) this.handoff = null
      }, 15000)
    },
    acceptHandoff() {
      const p = this.handoff?.percentage
      this.handoff = null
      if (p !== undefined) this.$refs.readerComponent?.goToPercentage?.(p)
    },
    clickListen() {
      if (this.isCompanionSession) {
        if (this.canSplit && !this.showSplitPanel) {
          this.setSplitView(true)
          return
        }
        AbsAudioPlayer.playPause()
        return
      }
      this.startListening()
    },
    async startListening(fromPage = null) {
      const companion = this.audioCompanion
      if (!companion || this.startingListen) return
      let startTime = null
      const pagePercentage = this.position.startPercentage
      if (this.syncMap && pagePercentage !== null) {
        const pageTime = this.syncMap.ebookToAudio(pagePercentage)
        const audio = this.audioProgress()
        const resumeTime = audio?.currentTime || 0
        if (fromPage === true || !resumeTime || audio?.isFinished) {
          startTime = pageTime
        } else if (Math.abs(pageTime - resumeTime) > 60) {
          const { value } = await Dialog.confirm({
            title: this.$strings.HeaderListenAlong,
            message: this.$getString('MessageListenFromPageOrResume', [this.$secondsToTimestamp(pageTime), this.$secondsToTimestamp(resumeTime)]),
            okButtonTitle: this.$strings.ButtonFromThisPage,
            cancelButtonTitle: this.$strings.ButtonResume
          })
          startTime = value ? pageTime : null
        }
      }
      this.startingListen = true
      setTimeout(() => (this.startingListen = false), 4000)
      this.followSuspended = false
      if (this.canSplit && this.ereaderSettings.splitView) this.splitViewOn = true

      const useLocal = companion.localId && !(this.$store.state.isCasting && companion.serverId)
      const libraryItemId = useLocal ? companion.localId : companion.serverId
      if (!libraryItemId) return
      this.$store.commit('setPlayerIsStartingPlayback', libraryItemId)
      this.$eventBus.$emit('play-item', { libraryItemId, serverLibraryItemId: companion.serverId, startTime })
    },
    playFromPage() {
      if (!this.syncMap) return
      const p = this.position.startPercentage
      if (p === null || p === undefined) return
      const time = this.syncMap.ebookToAudio(p)
      this.followSuspended = false
      if (this.isCompanionSession) {
        AbsAudioPlayer.seek({ value: time })
        if (!this.playerIsPlaying) AbsAudioPlayer.playPlayer()
      } else {
        this.startListening(true)
      }
    },
    toggleFollow() {
      const value = !this.ereaderSettings.followAudio
      this.setSetting('followAudio', value)
      if (value) this.jumpToNarration()
    },
    suspendFollow() {
      if (this.ereaderSettings.followAudio && this.isCompanionSession && this.playerIsPlaying) this.followSuspended = true
    },
    jumpToNarration() {
      this.followSuspended = false
      if (!this.syncMap || !this.isCompanionSession) return
      const target = this.syncMap.audioToEbook(this.playerCurrentTime)
      this.lastFollowJump = Date.now()
      this.$refs.readerComponent?.goToPercentage?.(target)
    },
    /** Turn pages automatically while the narration moves on */
    followNarration(time) {
      if (!this.isEpub || !this.ereaderSettings.followAudio || this.followSuspended) return
      if (!this.isCompanionSession || !this.playerIsPlaying || !this.syncMap || this.activeSheet || this.gesture) return
      const reader = this.$refs.readerComponent
      if (!reader?.getPosition || reader.flipper?.busy) return
      const pos = reader.getPosition()
      if (pos.startPercentage === null || pos.endPercentage === null) return
      const target = this.syncMap.audioToEbook(time)
      const span = Math.max(0.0005, pos.endPercentage - pos.startPercentage)
      if (target >= pos.startPercentage - span * 0.5 && target <= pos.endPercentage) return
      if (target > pos.endPercentage && target <= pos.endPercentage + span * 1.5) {
        reader.next()
        return
      }
      // Seeked or far off: jump (at most every 3 seconds)
      if (Date.now() - this.lastFollowJump < 3000) return
      this.lastFollowJump = Date.now()
      reader.goToPercentage(target)
    },
    expandPlayer() {
      this.$eventBus.$emit('expand-player')
    },
    setSplitView(value) {
      this.splitViewOn = !!value
    },
    updateWindowSize() {
      this.windowWidth = window.innerWidth
      this.windowHeight = window.innerHeight
      this.foldHingeX = this.getFoldHinge()
    },
    /** Viewport Segments API (foldables): x of the hinge when the screen is split left/right */
    getFoldHinge() {
      const segments = window.viewport?.segments
      if (Array.isArray(segments) && segments.length === 2) {
        const [a, b] = segments
        if (Math.abs(a.top - b.top) < 2 && b.left > a.left) return (a.right + b.left) / 2
      }
      return null
    },
    //
    // System
    //
    async initWatchVolume() {
      if (this.isInittingWatchVolume || !this.isEpub || !this.show) return
      this.isInittingWatchVolume = true
      try {
        const isWatching = await VolumeButtons.isWatching()

        if (this.ereaderSettings.navigateWithVolume !== 'none' && (this.ereaderSettings.navigateWithVolumeWhilePlaying || !this.isPlayerOpen)) {
          if (!isWatching.value) {
            const options = {
              disableSystemVolumeHandler: true,
              suppressVolumeIndicator: true
            }
            await VolumeButtons.watchVolume(options, this.volumePressed)
          }
        } else if (isWatching.value) {
          await VolumeButtons.clearWatch().catch((error) => {
            console.error('Failed to clear volume watch', error)
          })
        }
      } catch (error) {
        console.warn('Volume buttons not available', error)
      }

      this.isInittingWatchVolume = false
    },
    async initKeepScreenAwake() {
      try {
        if (this.ereaderSettings.keepScreenAwake) {
          await KeepAwake.keepAwake()
        } else {
          await KeepAwake.allowSleep()
        }
      } catch (error) {
        console.error('Failed to init keep screen awake', error)
      }
    },
    registerListeners() {
      this.$eventBus.$on('close-ebook', this.closeEvt)
      window.addEventListener('keydown', this.onKeydown)
      window.addEventListener('resize', this.updateWindowSize)
      this.updateWindowSize()
      this.$nextTick(() => {
        const content = this.$refs.content
        if (!content) return
        ;['touchstart', 'touchmove', 'touchend', 'touchcancel'].forEach((t) => content.addEventListener(t, this.contentTouchEvent, { passive: true }))
        ;['mousedown', 'mousemove', 'mouseup'].forEach((t) => content.addEventListener(t, this.contentMouseEvent))
        this._listenersOn = content
      })
      this.initWatchVolume()
      this.initKeepScreenAwake()
    },
    unregisterListeners() {
      this.$eventBus.$off('close-ebook', this.closeEvt)
      window.removeEventListener('keydown', this.onKeydown)
      window.removeEventListener('resize', this.updateWindowSize)
      const content = this._listenersOn
      if (content) {
        ;['touchstart', 'touchmove', 'touchend', 'touchcancel'].forEach((t) => content.removeEventListener(t, this.contentTouchEvent))
        ;['mousedown', 'mousemove', 'mouseup'].forEach((t) => content.removeEventListener(t, this.contentMouseEvent))
        this._listenersOn = null
      }
      VolumeButtons.clearWatch().catch((error) => {
        console.error('Failed to clear volume watch', error)
      })
      KeepAwake.allowSleep().catch((error) => {
        console.error('Failed to allow sleep', error)
      })
    },
    volumePressed(e) {
      if (this.ereaderSettings.navigateWithVolume == 'enabled') {
        if (e.direction == 'up') {
          this.userPrev()
        } else {
          this.userNext()
        }
      } else if (this.ereaderSettings.navigateWithVolume == 'mirrored') {
        if (e.direction == 'down') {
          this.userPrev()
        } else {
          this.userNext()
        }
      }
    }
  },
  beforeDestroy() {
    this.unregisterListeners()
  }
}
</script>

<style>
.reader-root {
  -webkit-tap-highlight-color: transparent;
}
.reader-main-split {
  border-left-width: 1px;
  border-left-style: solid;
}
.reader-toolbar,
.reader-bottom-controls {
  box-shadow: 0 0 18px rgba(0, 0, 0, 0.25);
}
.reader-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 9999px;
  flex: none;
}
.reader-icon-btn:active {
  background-color: rgba(127, 127, 127, 0.2);
}
.reader-icon-btn-active {
  background-color: rgba(127, 127, 127, 0.18);
}
.reader-chip {
  display: inline-flex;
  align-items: center;
  font-size: 0.8rem;
  padding: 0.35rem 0.7rem;
  margin: 0.15rem;
  border-radius: 9999px;
  border: 1px solid rgba(127, 127, 127, 0.3);
}
.reader-chip:disabled {
  opacity: 0.35;
}
.reader-chip-on {
  background-color: rgba(127, 127, 127, 0.22);
  border-color: transparent;
}
.reader-scrubber {
  -webkit-appearance: none;
  appearance: none;
  background: transparent;
  margin: 0;
}
.reader-scrubber::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 20px;
  height: 20px;
  border-radius: 9999px;
  background: var(--thumb);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
}
.reader-scrubber::-moz-range-thumb {
  width: 20px;
  height: 20px;
  border-radius: 9999px;
  background: var(--thumb);
  border: none;
}
.reader-audio-marker {
  margin-left: -5px;
  border-left: 5px solid transparent;
  border-right: 5px solid transparent;
  border-top: 7px solid;
}
.reader-sheet {
  box-shadow: 0 -8px 24px rgba(0, 0, 0, 0.3);
  padding-bottom: env(safe-area-inset-bottom);
  max-width: 720px;
  margin: 0 auto;
}
.reader-sheet-tall {
  height: 85%;
}
.reader-sheet-settings {
  max-height: 80%;
}
.reader-setting-row {
  display: flex;
  align-items: center;
  min-height: 3rem;
  margin-bottom: 0.25rem;
}
.reader-setting-label {
  font-size: 0.875rem;
  padding-right: 0.75rem;
  flex: 1 1 auto;
}
.reader-setting-section {
  font-size: 0.75rem;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  opacity: 0.6;
  margin: 1.25rem 0 0.75rem;
}
.reader-step-btn {
  width: 40px;
  height: 36px;
  border-radius: 9999px;
  border: 1px solid rgba(127, 127, 127, 0.35);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.reader-theme-swatch {
  width: 52px;
  height: 52px;
  border-radius: 9999px;
  border-width: 2px;
  border-style: solid;
}
.reader-theme-swatch-on {
  border-width: 3px;
}
.reader-mark {
  background-color: rgba(255, 200, 0, 0.45);
  color: inherit;
  border-radius: 2px;
}
.reader-slide-top-enter-active,
.reader-slide-top-leave-active,
.reader-slide-bottom-enter-active,
.reader-slide-bottom-leave-active {
  transition: transform 0.22s cubic-bezier(0.2, 0, 0, 1), opacity 0.22s;
}
.reader-slide-top-enter,
.reader-slide-top-leave-to {
  transform: translateY(-100%);
  opacity: 0;
}
.reader-slide-bottom-enter,
.reader-slide-bottom-leave-to {
  transform: translateY(100%);
  opacity: 0;
}
.reader-fade-enter-active,
.reader-fade-leave-active {
  transition: opacity 0.2s;
}
.reader-fade-enter,
.reader-fade-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .reader-slide-top-enter-active,
  .reader-slide-top-leave-active,
  .reader-slide-bottom-enter-active,
  .reader-slide-bottom-leave-active {
    transition: opacity 0.15s;
  }
  .reader-slide-top-enter,
  .reader-slide-top-leave-to,
  .reader-slide-bottom-enter,
  .reader-slide-bottom-leave-to {
    transform: none;
  }
}
</style>
