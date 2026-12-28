<template>
  <!-- Main container - only shows when playback session exists, applies fullscreen/platform classes -->
  <div v-if="playbackSession" v-show="!hiddenForReader" id="streamContainer" class="fixed top-0 left-0 layout-wrapper right-0 z-50 pointer-events-none" :class="{ fullscreen: showFullscreen, 'ios-player': $platform === 'ios', 'web-player': $platform === 'web' }">
    <!-- Fullscreen overlays: colored background and menu overlays -->
    <transition name="player-overlay">
    <div v-if="showFullscreen" class="w-full h-full z-10 absolute top-0 left-0 pointer-events-auto" :style="{ backgroundColor: coverRgb }">
      <!-- Background gradient for player -->
      <div class="w-full h-full absolute top-0 left-0 pointer-events-none" style="background: var(--gradient-audio-player)" />

      <!-- Collapse button - minimizes player -->
      <div class="top-4 left-4 absolute cursor-pointer">
        <span class="material-symbols text-5xl" :class="{ 'text-black text-opacity-75': coverBgIsLight && theme !== 'black' }" @click="collapseFullscreen">keyboard_arrow_down</span>
      </div>

      <!-- Cast button - Chromecast toggle -->
      <div v-show="showCastBtn" class="top-6 right-16 absolute cursor-pointer">
        <span class="material-symbols text-3xl" :class="coverBgIsLight && theme !== 'black' ? 'text-black' : ''" @click="castClick">{{ isCasting ? 'cast_connected' : 'cast' }}</span>
      </div>

      <!-- Player options menu button -->
      <div class="top-6 right-4 absolute cursor-pointer">
        <span class="material-symbols text-3xl" :class="{ 'text-black text-opacity-75': coverBgIsLight && theme !== 'black' }" @click="showMoreMenuDialog = true">more_vert</span>
      </div>

      <!-- Playback method indicator (Direct/Local/Transcode) -->
      <p class="top-4 absolute left-0 right-0 mx-auto text-center uppercase tracking-widest text-opacity-75 z-50" :class="{ 'text-black text-opacity-75': coverBgIsLight && theme !== 'black' }" style="font-size: 10px">{{ isDirectPlayMethod ? $strings.LabelPlaybackDirect : isLocalPlayMethod ? $strings.LabelPlaybackLocal : $strings.LabelPlaybackTranscode }}</p>
    </div>
    </transition>

    <!-- Overall book progress bar -->
    <div v-if="playerSettings.useChapterTrack && playerSettings.useTotalTrack && showFullscreen" class="absolute total-track w-full z-30 px-6">
      <div class="flex">
        <p class="text-fg tabular-nums text-sm">{{ currentTimePretty }}</p>
        <div class="flex-grow" />
        <p class="text-fg-muted tabular-nums text-sm">{{ totalTimeRemainingPretty }}</p>
      </div>
      <div class="w-full relative">
        <div class="h-1 w-full bg-track/50 relative rounded-full overflow-hidden">
          <div ref="totalReadyTrack" class="h-full bg-track-buffered absolute top-0 left-0 pointer-events-none rounded-full" />
          <div ref="totalBufferedTrack" class="h-full bg-track absolute top-0 left-0 pointer-events-none rounded-full" />
          <div ref="totalPlayedTrack" class="h-full bg-track-cursor absolute top-0 left-0 pointer-events-none rounded-full" />
        </div>
        <template v-if="showFullscreen">
            <span v-for="tick in totalTrackChapterTicks" :key="`tick-${tick}`" class="absolute top-0 h-full w-0.5 bg-black/60 pointer-events-none" :style="{ left: tick + '%' }" />
            <span v-for="mark in totalTrackBookmarks" :key="`mark-${mark}`" class="player-bookmark-mark" :style="{ left: mark + '%' }" />
          </template>
      </div>
    </div>

    <!-- Book cover wrapper  -->
    <div class="cover-wrapper absolute z-30 pointer-events-auto" @click="clickContainer">
      <div class="w-full h-full flex justify-center">
        <covers-book-cover v-if="libraryItem || localLibraryItemCoverSrc" ref="cover" :library-item="libraryItem" :download-cover="localLibraryItemCoverSrc" :width="bookCoverWidth" :book-cover-aspect-ratio="bookCoverAspectRatio" raw @imageLoaded="coverImageLoaded" />
      </div>

      <!-- Sync failed indicator - shows error icon if progress sync failed -->
      <div v-if="syncStatus === $constants.SyncStatus.FAILED" class="absolute top-0 left-0 w-full h-full flex items-center justify-center z-30" @click.stop="showSyncsFailedDialog">
        <span class="material-symbols text-error text-3xl">error</span>
      </div>
    </div>

    <!-- Title and author text -->
    <div class="title-author-texts absolute z-30 left-0 right-0 overflow-hidden" @click="clickTitleAndAuthor">
      <div ref="titlewrapper" class="overflow-hidden relative">
        <p class="title-text whitespace-nowrap"></p>
      </div>
      <p class="author-text text-fg text-opacity-75 truncate">{{ authorName }}</p>
    </div>

    <div id="playerContent" class="playerContainer w-full z-20 absolute bottom-0 left-0 right-0 p-2 pointer-events-auto" :style="{ backgroundColor: showFullscreen ? '' : coverRgb }" @click="clickContainer">
      <!-- Top controls bar - fullscreen only: bookmarks, speed, sleep timer, chapters -->
      <div v-if="showFullscreen" class="absolute bottom-4 left-0 right-0 w-full mx-auto px-6" style="max-width: 414px">
        <div class="flex items-center justify-evenly pointer-events-auto">
          <span v-if="!isPodcast && serverLibraryItemId && socketConnected" class="player-action material-symbols text-3xl text-fg-muted cursor-pointer" :class="{ fill: bookmarks.length }" aria-label="Bookmarks" @click="$emit('showBookmarks')">bookmark</span>

          <button type="button" class="h-9 px-3 rounded-full border border-fg/25 text-fg font-semibold tabular-nums" aria-label="Playback speed" @click="$emit('selectPlaybackSpeed')">{{ currentPlaybackRate }}x</button>
          <svg v-if="!sleepTimerRunning" xmlns="http://www.w3.org/2000/svg" class="player-action p-2.5 text-fg-muted cursor-pointer" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-label="Sleep timer" @click.stop="$emit('showSleepTimer')">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
          </svg>
          <div v-else class="player-action flex items-center justify-around cursor-pointer" @click.stop="$emit('showSleepTimer')">
            <p class="font-semibold tabular-nums text-brass">{{ sleepTimeRemainingPretty }}</p>
          </div>

          <span class="player-action material-symbols text-3xl cursor-pointer" :class="showChaptersPane ? 'text-brass' : chapters.length ? 'text-fg text-opacity-75' : 'text-fg text-opacity-10'" aria-label="Chapters" @click="clickChaptersBtn">format_list_bulleted</span>
        </div>
      </div>
      <div v-else class="w-full h-full absolute top-0 left-0 pointer-events-none" style="background: var(--gradient-minimized-audio-player)" />

      <!-- Playback controls - jump buttons, play/pause, chapter navigation -->
      <div id="playerControls" class="absolute right-0 bottom-0 mx-auto" style="max-width: 414px">
        <div class="flex items-center max-w-full" :class="playerSettings.lockUi ? 'justify-center' : 'justify-between'">
          <span v-show="showFullscreen && !playerSettings.lockUi" class="material-symbols next-icon text-fg cursor-pointer" :class="showLoadingState ? 'text-opacity-10' : 'text-opacity-75'" @click.stop="jumpChapterStart">first_page</span>
          <div v-show="!playerSettings.lockUi" class="jump-icon text-fg cursor-pointer flex flex-col items-center" :class="showLoadingState ? 'text-opacity-10' : 'text-opacity-75'" @click.stop="jumpBackwards">
            <span class="material-symbols text-3xl leading-none">replay</span>
            <span v-if="showFullscreen" class="jump-label text-[10px] font-semibold leading-tight">{{ jumpBackwardsLabel }}</span>
          </div>
          <div class="play-btn cursor-pointer shadow-sm flex items-center justify-center rounded-full text-primary mx-4 relative overflow-hidden" :style="{ backgroundColor: coverRgb }" :class="{ 'animate-spin': seekLoading }" @mousedown.prevent @mouseup.prevent @click.stop="playPauseClick">
            <div v-if="!coverBgIsLight" class="absolute top-0 left-0 w-full h-full bg-white bg-opacity-20 pointer-events-none" />

            <span v-if="!showLoadingState" class="material-symbols fill" :class="{ 'text-white': coverRgb && !coverBgIsLight }">{{ seekLoading ? 'autorenew' : !isPlaying ? 'play_arrow' : 'pause' }}</span>
            <widgets-spinner-icon v-else class="h-8 w-8" />
          </div>
          <div v-show="!playerSettings.lockUi" class="jump-icon text-fg cursor-pointer flex flex-col items-center" :class="showLoadingState ? 'text-opacity-10' : 'text-opacity-75'" @click.stop="jumpForward">
            <span class="material-symbols text-3xl leading-none">forward_media</span>
            <span v-if="showFullscreen" class="jump-label text-[10px] font-semibold leading-tight">{{ jumpForwardLabel }}</span>
          </div>
          <span v-show="showFullscreen && !playerSettings.lockUi" class="material-symbols next-icon text-fg cursor-pointer" :class="nextChapter && !showLoadingState ? 'text-opacity-75' : 'text-opacity-10'" @click.stop="jumpNextChapter">last_page</span>
        </div>
      </div>

      <!-- Chapter progress bar -->
      <div id="playerTrack" class="absolute left-0 w-full px-6">
        <div class="flex pointer-events-none">
          <p class="text-fg tabular-nums text-sm" ref="currentTimestamp">0:00</p>
          <div class="flex-grow" />
          <p class="text-fg-muted tabular-nums text-sm">{{ timeRemainingPretty }}</p>
        </div>
        <div class="relative">
        <div ref="track" class="h-1.5 w-full bg-track/50 relative rounded-full overflow-hidden" :class="{ 'animate-pulse': showLoadingState }" @click.stop>
          <div ref="readyTrack" class="h-full bg-track-buffered absolute top-0 left-0 rounded-full pointer-events-none" />
          <div ref="bufferedTrack" class="h-full bg-track absolute top-0 left-0 rounded-full pointer-events-none" />
          <div ref="playedTrack" class="h-full bg-track-cursor absolute top-0 left-0 rounded-full pointer-events-none" />
        </div>
        <template v-if="showFullscreen">
            <span v-for="tick in mainTrackChapterTicks" :key="`tick-${tick}`" class="absolute top-0 h-full w-0.5 bg-black/60 pointer-events-none" :style="{ left: tick + '%' }" />
            <span v-for="mark in mainTrackBookmarks" :key="`mark-${mark}`" class="player-bookmark-mark" :style="{ left: mark + '%' }" />
          </template>
          <!-- Drag handle: sits outside the track so its overflow-hidden does not clip it -->
          <div v-show="showFullscreen && !playerSettings.lockUi" ref="trackCursor" class="player-track-cursor" @touchstart="touchstartCursor" @click.stop>
            <div ref="trackCursorThumb" class="player-track-thumb bg-track-cursor" :class="{ 'is-dragging': isDraggingCursor }" />
          </div>
        </div>
      </div>
    </div>

    <!-- Chapters beside the controls on wide windows -->
    <app-player-chapters-pane v-if="showChaptersPane && showFullscreen" :chapters="chapters" :current-chapter="currentChapter" :playback-rate="currentPlaybackRate" @select="selectChapter" @close="showChaptersPane = false" />

    <!-- Chapters modal - lists chapters for navigation -->
    <modals-chapters-modal v-model="showChapterModal" :current-chapter="currentChapter" :chapters="chapters" :playback-rate="currentPlaybackRate" @select="selectChapter" />
    <!-- More menu dialog - player settings and options -->
    <modals-dialog v-model="showMoreMenuDialog" :items="menuItems" width="80vw" @action="clickMenuAction" />
  </div>
</template>

<script>
import { Capacitor } from '@capacitor/core'
import { AbsAudioPlayer } from '@/plugins/capacitor'
import { Dialog } from '@capacitor/dialog'
import { getAverageColorFromCoverUrl } from '@/utils/coverAverageColor'
import WrappingMarquee from '@/assets/WrappingMarquee.js'
import jumpLabelMixin from '@/mixins/jumpLabel'

// Keep in sync with .player-track-cursor and .player-track-thumb
const TRACK_CURSOR_SIZE = 48
const TRACK_THUMB_SIZE = 16

export default {
  props: {
    bookmarks: {
      type: Array,
      default: () => []
    },
    sleepTimerRunning: Boolean,
    sleepTimeRemaining: Number,
    serverLibraryItemId: String
  },
  mixins: [jumpLabelMixin],
  data() {
    return {
      windowHeight: 0,
      windowWidth: 0,
      playbackSession: null,
      showChapterModal: false,
      showFullscreen: false,
      totalDuration: 0,
      currentPlaybackRate: 1,
      currentTime: 0,
      bufferedTime: 0,
      playInterval: null,
      trackWidth: 0,
      isPlaying: false,
      isEnded: false,
      volume: 0.5,
      readyTrackWidth: 0,
      seekedTime: 0,
      seekLoading: false,
      touchStartY: 0,
      touchStartTime: 0,
      playerSettings: {
        useChapterTrack: false,
        useTotalTrack: true,
        scaleElapsedTimeBySpeed: true,
        lockUi: false
      },
      isLoading: false,
      isCheckingServerProgress: false,
      isDraggingCursor: false,
      draggingTouchStartX: 0,
      draggingTouchStartTime: 0,
      draggingCurrentTime: 0,
      syncStatus: 0,
      showMoreMenuDialog: false,
      coverRgb: 'rgb(47, 40, 34)',
      coverBgIsLight: false,
      titleMarquee: null,
      isRefreshingUI: false,
      autoExpandedForTabletop: false,
      showChaptersPane: false
    }
  },
  watch: {
    hiddenForReader(hidden) {
      // Track widths could not be measured while hidden behind the reader
      if (!hidden) this.$nextTick(() => this.refreshUI())
    },
    showFullscreen(val) {
      this.animateCoverTravel()
      if (!val) {
        this.autoExpandedForTabletop = false
        this.showChaptersPane = false
      }
      this.updateScreenSize()
      this.$store.commit('setPlayerFullscreen', !!val)
      document.querySelector('body').style.backgroundColor = this.showFullscreen ? this.coverRgb : ''
    },
    bookCoverAspectRatio() {
      this.updateScreenSize()
    },
    devicePosture(posture, previousPosture) {
      if (posture === 'tabletop') this.showChaptersPane = false
      if (posture === 'tabletop') {
        // Standing the device on its hinge is a request for the now playing view
        const isBusy = this.$store.state.globals.isModalOpen || this.$store.state.showReader
        if (this.playbackSession && !this.showFullscreen && !isBusy) {
          this.expandToFullscreen()
          this.autoExpandedForTabletop = true
        }
      } else if (previousPosture === 'tabletop' && this.autoExpandedForTabletop) {
        this.collapseFullscreen()
      }
      this.screenOrientationChange()
    },
    title(val) {
      if (this.titleMarquee) this.titleMarquee.init(val)
    }
  },
  computed: {
    /** The ebook reader shows its own listening controls; only the fullscreen player is shown above it */
    hiddenForReader() {
      return this.$store.state.showReader && !this.showFullscreen
    },
    theme() {
      return document.documentElement.dataset.theme || 'dark'
    },
    menuItems() {
      const items = []
      // TODO: Implement on iOS
      if (this.$platform !== 'ios' && !this.isPodcast && this.mediaId) {
        items.push({
          text: this.$strings.ButtonHistory,
          value: 'history',
          icon: 'history'
        })
      }

      items.push(
        ...[
          {
            text: this.$strings.LabelTotalTrack,
            value: 'total_track',
            icon: this.playerSettings.useTotalTrack ? 'check_box' : 'check_box_outline_blank'
          },
          {
            text: this.$strings.LabelChapterTrack,
            value: 'chapter_track',
            icon: this.playerSettings.useChapterTrack ? 'check_box' : 'check_box_outline_blank'
          },
          {
            text: this.$strings.LabelScaleElapsedTimeBySpeed,
            value: 'scale_elapsed_time',
            icon: this.playerSettings.scaleElapsedTimeBySpeed ? 'check_box' : 'check_box_outline_blank'
          },
          {
            text: this.playerSettings.lockUi ? this.$strings.LabelUnlockPlayer : this.$strings.LabelLockPlayer,
            value: 'lock',
            icon: this.playerSettings.lockUi ? 'lock' : 'lock_open'
          },
          {
            text: this.$strings.LabelClosePlayer,
            value: 'close',
            icon: 'close'
          }
        ]
      )

      return items
    },
    jumpForwardLabel() {
      return this.getJumpLabel(this.jumpForwardTime)
    },
    jumpBackwardsLabel() {
      return this.getJumpLabel(this.jumpBackwardsTime)
    },
    jumpForwardTime() {
      return this.$store.getters['getJumpForwardTime']
    },
    jumpBackwardsTime() {
      return this.$store.getters['getJumpBackwardsTime']
    },
    bookCoverAspectRatio() {
      return this.$store.getters['libraries/getBookCoverAspectRatio']
    },
    devicePosture() {
      return this.$store.state.globals.foldState.posture
    },
    allChapterTicks() {
      if (this.chapters.length < 2 || !this.totalDuration) return []
      return this.chapters.slice(1).map((chapter) => (chapter.start / this.totalDuration) * 100)
    },
    allBookmarkMarks() {
      if (!this.totalDuration) return []
      return this.bookmarks.map((bookmark) => (bookmark.time / this.totalDuration) * 100)
    },
    totalTrackChapterTicks() {
      return this.allChapterTicks
    },
    totalTrackBookmarks() {
      return this.allBookmarkMarks
    },
    mainTrackChapterTicks() {
      return this.playerSettings.useChapterTrack ? [] : this.allChapterTicks
    },
    mainTrackBookmarks() {
      if (!this.playerSettings.useChapterTrack || !this.currentChapter) return this.allBookmarkMarks
      const { start, end } = this.currentChapter
      return this.bookmarks.filter((bookmark) => bookmark.time >= start && bookmark.time < end).map((bookmark) => ((bookmark.time - start) / (end - start)) * 100)
    },
    bookCoverWidth() {
      if (this.showFullscreen) return this.fullscreenBookCoverWidth
      return 48 / this.bookCoverAspectRatio
    },
    fullscreenBookCoverWidth() {
      // Keep in sync with the two column media queries below
      if (this.windowWidth < this.windowHeight && this.windowWidth < 600) {
        // Single column
        let sideSpace = 20
        if (this.bookCoverAspectRatio === 1.6) sideSpace += (this.windowWidth - sideSpace) * 0.375

        const availableHeight = this.windowHeight - 412
        let width = this.windowWidth - sideSpace
        const totalHeight = width * this.bookCoverAspectRatio
        if (totalHeight > availableHeight) {
          width = availableHeight / this.bookCoverAspectRatio
        }
        return width
      } else {
        // Two columns
        const heightScale = (this.windowHeight - 200) / 651
        if (this.bookCoverAspectRatio === 1) {
          return 260 * heightScale
        }
        return 190 * heightScale
      }
    },
    showLoadingState() {
      return this.isLoading || this.isCheckingServerProgress
    },
    showCastBtn() {
      return this.$store.state.isCastAvailable
    },
    isCasting() {
      return this.mediaPlayer === 'cast-player'
    },
    mediaPlayer() {
      return this.playbackSession?.mediaPlayer || null
    },
    mediaType() {
      return this.playbackSession?.mediaType || null
    },
    isPodcast() {
      return this.mediaType === 'podcast'
    },
    mediaMetadata() {
      return this.playbackSession?.mediaMetadata || null
    },
    libraryItem() {
      return this.playbackSession?.libraryItem || null
    },
    localLibraryItem() {
      return this.playbackSession?.localLibraryItem || null
    },
    localLibraryItemCoverSrc() {
      var localItemCover = this.localLibraryItem?.coverContentUrl || null
      if (localItemCover) return Capacitor.convertFileSrc(localItemCover)
      return null
    },
    playMethod() {
      return this.playbackSession?.playMethod || 0
    },
    isLocalPlayMethod() {
      return this.playMethod == this.$constants.PlayMethod.LOCAL
    },
    isDirectPlayMethod() {
      return this.playMethod == this.$constants.PlayMethod.DIRECTPLAY
    },
    title() {
      const mediaItemTitle = this.playbackSession?.displayTitle || this.mediaMetadata?.title || 'Title'
      if (this.currentChapterTitle) {
        if (this.showFullscreen) return this.currentChapterTitle
        return `${mediaItemTitle} | ${this.currentChapterTitle}`
      }
      return mediaItemTitle
    },
    authorName() {
      if (this.playbackSession) return this.playbackSession.displayAuthor
      return this.mediaMetadata?.authorName || 'Author'
    },
    chapters() {
      return this.playbackSession?.chapters || []
    },
    currentChapter() {
      if (!this.chapters.length) return null
      return this.chapters.find((ch) => Number(Number(ch.start).toFixed(2)) <= this.currentTime && Number(Number(ch.end).toFixed(2)) > this.currentTime)
    },
    nextChapter() {
      if (!this.chapters.length) return
      return this.chapters.find((c) => Number(Number(c.start).toFixed(2)) > this.currentTime)
    },
    currentChapterTitle() {
      return this.currentChapter?.title || ''
    },
    currentChapterDuration() {
      return this.currentChapter ? this.currentChapter.end - this.currentChapter.start : this.totalDuration
    },
    totalDurationPretty() {
      return this.$secondsToTimestamp(this.totalDuration)
    },
    currentTimePretty() {
      let currentTimeToUse = this.isDraggingCursor ? this.draggingCurrentTime : this.currentTime
      if (this.playerSettings.scaleElapsedTimeBySpeed) {
        currentTimeToUse = currentTimeToUse / this.currentPlaybackRate
      }
      return this.$secondsToTimestamp(currentTimeToUse)
    },
    timeRemaining() {
      let currentTimeToUse = this.isDraggingCursor ? this.draggingCurrentTime : this.currentTime
      if (this.playerSettings.useChapterTrack && this.currentChapter) {
        var currChapTime = currentTimeToUse - this.currentChapter.start
        return (this.currentChapterDuration - currChapTime) / this.currentPlaybackRate
      }
      return this.totalTimeRemaining
    },
    totalTimeRemaining() {
      let currentTimeToUse = this.isDraggingCursor ? this.draggingCurrentTime : this.currentTime
      return (this.totalDuration - currentTimeToUse) / this.currentPlaybackRate
    },
    totalTimeRemainingPretty() {
      if (this.totalTimeRemaining < 0) {
        return this.$secondsToTimestamp(this.totalTimeRemaining * -1)
      }
      return '-' + this.$secondsToTimestamp(this.totalTimeRemaining)
    },
    timeRemainingPretty() {
      if (this.timeRemaining < 0) {
        return this.$secondsToTimestamp(this.timeRemaining * -1)
      }
      return '-' + this.$secondsToTimestamp(this.timeRemaining)
    },
    sleepTimeRemainingPretty() {
      if (!this.sleepTimeRemaining) return '0s'
      var secondsRemaining = Math.round(this.sleepTimeRemaining)
      if (secondsRemaining > 91) {
        return Math.ceil(secondsRemaining / 60) + 'm'
      } else {
        return secondsRemaining + 's'
      }
    },
    socketConnected() {
      return this.$store.state.socketConnected
    },
    mediaId() {
      if (this.isPodcast || !this.playbackSession) return null
      if (this.playbackSession.libraryItemId) {
        return this.playbackSession.episodeId ? `${this.playbackSession.libraryItemId}-${this.playbackSession.episodeId}` : this.playbackSession.libraryItemId
      }
      const localLibraryItem = this.playbackSession.localLibraryItem
      if (!localLibraryItem) return null

      return this.playbackSession.localEpisodeId ? `${localLibraryItem.id}-${this.playbackSession.localEpisodeId}` : localLibraryItem.id
    }
  },
  methods: {
    showSyncsFailedDialog() {
      Dialog.alert({
        title: this.$strings.HeaderProgressSyncFailed,
        message: this.$strings.MessageProgressSyncFailed,
        cancelText: this.$strings.ButtonOk
      })
    },
    clickChaptersBtn() {
      if (!this.chapters.length) return
      if (this.windowWidth >= 600 && this.devicePosture !== 'tabletop') {
        this.showChaptersPane = !this.showChaptersPane
        return
      }
      this.showChapterModal = true
    },
    async coverImageLoaded(fullCoverUrl) {
      if (!fullCoverUrl) return
      const avg = await getAverageColorFromCoverUrl(this, fullCoverUrl)
      if (!avg) {
        this.coverRgb = 'rgb(47, 40, 34)'
        this.coverBgIsLight = false
      } else {
        this.coverRgb = avg.rgba
        this.coverBgIsLight = avg.isLight
      }
    },
    clickTitleAndAuthor() {
      if (!this.showFullscreen) return
      const llid = this.serverLibraryItemId || this.libraryItem?.id || this.localLibraryItem?.id
      if (llid) {
        this.$router.push(`/item/${llid}`)
        this.showFullscreen = false
      }
    },
    async selectChapter(chapter) {
      await this.$hapticsImpact()
      this.seek(chapter.start)
      this.showChapterModal = false
    },
    async castClick() {
      await this.$hapticsImpact()
      if (this.isLocalPlayMethod) {
        this.$eventBus.$emit('cast-local-item')
        return
      }
      AbsAudioPlayer.requestSession()
    },
    clickContainer() {
      this.expandToFullscreen()
    },
    expandToFullscreen() {
      this.showFullscreen = true
      if (this.titleMarquee) this.titleMarquee.reset()

      this.$nextTick(() => {
        this.measureAndUpdateTrackWidth()
      })
    },
    collapseFullscreen() {
      this.showFullscreen = false
      if (this.titleMarquee) this.titleMarquee.reset()

      this.forceCloseDropdownMenu()
    },
    async jumpNextChapter() {
      await this.$hapticsImpact()
      if (this.showLoadingState) return
      if (!this.nextChapter) return
      this.seek(this.nextChapter.start)
    },
    async jumpChapterStart() {
      await this.$hapticsImpact()
      if (this.showLoadingState) return
      if (!this.currentChapter) {
        return this.restart()
      }

      // If 4 seconds or less into current chapter, then go to previous
      if (this.currentTime - this.currentChapter.start <= 4) {
        const currChapterIndex = this.chapters.findIndex((ch) => Number(ch.start) <= this.currentTime && Number(ch.end) >= this.currentTime)
        if (currChapterIndex > 0) {
          const prevChapter = this.chapters[currChapterIndex - 1]
          this.seek(prevChapter.start)
        }
      } else {
        this.seek(this.currentChapter.start)
      }
    },
    showSleepTimerModal() {
      this.$emit('showSleepTimer')
    },
    async setPlaybackSpeed(speed) {
      console.log(`[AudioPlayer] Set Playback Rate: ${speed}`)
      this.currentPlaybackRate = speed
      this.updateTimestamp()
      AbsAudioPlayer.setPlaybackSpeed({ value: speed })
    },
    restart() {
      this.seek(0)
    },
    async jumpBackwards() {
      await this.$hapticsImpact()
      if (this.showLoadingState) return
      AbsAudioPlayer.seekBackward({ value: this.jumpBackwardsTime })
    },
    async jumpForward() {
      await this.$hapticsImpact()
      if (this.showLoadingState) return
      AbsAudioPlayer.seekForward({ value: this.jumpForwardTime })
    },
    setStreamReady() {
      this.readyTrackWidth = this.trackWidth
      this.updateReadyTrack()
    },
    setChunksReady(chunks, numSegments) {
      let largestSeg = 0
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i]
        if (typeof chunk === 'string') {
          const chunkRange = chunk.split('-').map((c) => Number(c))
          if (chunkRange.length < 2) continue
          if (chunkRange[1] > largestSeg) largestSeg = chunkRange[1]
        } else if (chunk > largestSeg) {
          largestSeg = chunk
        }
      }
      const percentageReady = largestSeg / numSegments
      const widthReady = Math.round(this.trackWidth * percentageReady)
      if (this.readyTrackWidth === widthReady) {
        return
      }
      this.readyTrackWidth = widthReady
      this.updateReadyTrack()
    },
    updateReadyTrack() {
      if (!this.$refs.readyTrack) return

      if (this.playerSettings.useChapterTrack) {
        if (this.$refs.totalReadyTrack && this.trackWidth) {
          const readyPercent = (this.readyTrackWidth / this.trackWidth) * 100
          this.$refs.totalReadyTrack.style.width = readyPercent + '%'
        }
        this.$refs.readyTrack.style.width = '100%'
      } else if (this.trackWidth) {
        const readyPercent = (this.readyTrackWidth / this.trackWidth) * 100
        this.$refs.readyTrack.style.width = readyPercent + '%'
      }
    },
    updateTimestamp() {
      const ts = this.$refs.currentTimestamp
      if (!ts) {
        console.error('No timestamp el')
        return
      }

      let currentTime = this.isDraggingCursor ? this.draggingCurrentTime : this.currentTime
      if (this.playerSettings.useChapterTrack && this.currentChapter) {
        currentTime = Math.max(0, currentTime - this.currentChapter.start)
      }
      if (this.playerSettings.scaleElapsedTimeBySpeed) {
        currentTime = currentTime / this.currentPlaybackRate
      }

      ts.innerText = this.$secondsToTimestamp(currentTime)
    },
    timeupdate() {
      this.$store.commit('setPlayerCurrentTime', this.currentTime)
      if (!this.$refs.playedTrack) {
        console.error('Invalid no played track ref')
        return
      }
      this.$emit('updateTime', this.currentTime)

      if (this.seekLoading) {
        this.seekLoading = false
        if (this.$refs.playedTrack) {
          this.$refs.playedTrack.classList.remove('bg-yellow-300')
          this.$refs.playedTrack.classList.add('bg-gray-200')
        }
      }

      this.updateTimestamp()
      this.updateTrack()
    },
    updateTrack() {
      // Update progress track UI
      let currentTimeToUse = this.isDraggingCursor ? this.draggingCurrentTime : this.currentTime
      let percentDone = currentTimeToUse / this.totalDuration
      const totalPercentDone = percentDone
      let bufferedPercent = this.bufferedTime / this.totalDuration
      const totalBufferedPercent = bufferedPercent

      if (this.playerSettings.useChapterTrack && this.currentChapter) {
        const currChapTime = currentTimeToUse - this.currentChapter.start
        percentDone = currChapTime / this.currentChapterDuration
        bufferedPercent = Math.max(0, Math.min(1, (this.bufferedTime - this.currentChapter.start) / this.currentChapterDuration))
      }

      const playedPercent = percentDone * 100
      const bufferedPercentWidth = bufferedPercent * 100
      if (this.$refs.playedTrack) {
        this.$refs.playedTrack.style.width = playedPercent + '%'
      }
      if (this.$refs.bufferedTrack) {
        this.$refs.bufferedTrack.style.width = bufferedPercentWidth + '%'
      }

      this.updateTrackCursor(percentDone)

      if (this.playerSettings.useChapterTrack) {
        if (this.$refs.totalPlayedTrack) this.$refs.totalPlayedTrack.style.width = totalPercentDone * 100 + '%'
        if (this.$refs.totalBufferedTrack) this.$refs.totalBufferedTrack.style.width = totalBufferedPercent * 100 + '%'
      }
    },
    updateTrackCursor(percentDone) {
      if (!this.$refs.trackCursor || !this.$refs.trackCursorThumb || !this.$refs.track) return

      const trackWidth = this.$refs.track.clientWidth
      const thumbCenter = Math.round(Math.min(1, Math.max(0, percentDone || 0)) * trackWidth)

      // Center the touch target on the thumb, but at the ends of the track shift it inward
      // so that it stays clear of the screen edges where the system back gesture starts
      const maxLeft = trackWidth + TRACK_THUMB_SIZE / 2 - TRACK_CURSOR_SIZE
      const cursorLeft = Math.max(-TRACK_THUMB_SIZE / 2, Math.min(maxLeft, thumbCenter - TRACK_CURSOR_SIZE / 2))
      this.$refs.trackCursor.style.left = cursorLeft + 'px'
      this.$refs.trackCursorThumb.style.left = thumbCenter - cursorLeft - TRACK_THUMB_SIZE / 2 + 'px'
    },
    seek(time) {
      if (this.showLoadingState) return
      if (this.seekLoading) {
        console.error('Already seek loading', this.seekedTime)
        return
      }

      this.seekedTime = time
      this.seekLoading = true

      // Pass fractional seconds so seeks to non-integer chapter starts don't truncate
      AbsAudioPlayer.seek({ value: time })

      if (this.$refs.playedTrack) {
        let perc = time / this.totalDuration
        if (this.playerSettings.useChapterTrack && this.currentChapter) {
          perc = Math.min(1, Math.max(0, (time - this.currentChapter.start) / this.currentChapterDuration))
        }
        this.$refs.playedTrack.style.width = perc * 100 + '%'
        this.updateTrackCursor(perc)

        this.$refs.playedTrack.classList.remove('bg-gray-200')
        this.$refs.playedTrack.classList.add('bg-yellow-300')
      }
    },
    touchstartCursor(e) {
      if (!e || !e.touches || !this.$refs.track || !this.showFullscreen || this.playerSettings.lockUi) return

      this.$hapticsImpact()
      this.isDraggingCursor = true
      this.draggingTouchStartX = e.touches[0].pageX
      this.draggingTouchStartTime = this.currentTime
      this.draggingCurrentTime = this.currentTime
      this.updateTrack()
    },
    async playPauseClick() {
      await this.$hapticsImpact()
      if (this.showLoadingState) return

      this.isPlaying = !!((await AbsAudioPlayer.playPause()) || {}).playing
      this.isEnded = false
    },
    setIsCheckingServerProgress(value) {
      this.isCheckingServerProgress = !!value
    },
    play() {
      AbsAudioPlayer.playPlayer()
      this.startPlayInterval()
      this.isPlaying = true
    },
    pause() {
      AbsAudioPlayer.pausePlayer()
      this.stopPlayInterval()
      this.isPlaying = false
    },
    startPlayInterval() {
      clearInterval(this.playInterval)
      this.playInterval = setInterval(async () => {
        var data = await AbsAudioPlayer.getCurrentTime()
        this.currentTime = Number(data.value.toFixed(2))
        this.bufferedTime = Number(data.bufferedTime.toFixed(2))
        this.timeupdate()
      }, 1000)
    },
    stopPlayInterval() {
      clearInterval(this.playInterval)
    },
    resetStream(startTime) {
      this.closePlayback()
    },
    touchstart(e) {
      if (!e.changedTouches || this.$store.state.globals.isModalOpen) return
      const touchPosY = e.changedTouches[0].pageY
      // when minimized only listen to touchstart on the player
      if (!this.showFullscreen && !e.target.closest?.('#playerContent, .cover-wrapper, .title-author-texts')) return

      // for ios
      if (!this.showFullscreen && e.pageX < 20) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }

      this.touchStartY = touchPosY
      this.touchStartTime = Date.now()
    },
    touchend(e) {
      if (!e.changedTouches) return
      const touchDuration = Date.now() - this.touchStartTime
      const touchEndY = e.changedTouches[0].pageY
      const touchDistanceY = touchEndY - this.touchStartY

      // reset touch start data
      this.touchStartTime = 0
      this.touchStartY = 0

      if (this.isDraggingCursor) {
        if (this.draggingCurrentTime !== this.currentTime) {
          this.seek(this.draggingCurrentTime)
        }
        this.isDraggingCursor = false
      } else {
        if (touchDuration > 1200) {
          // console.log('touch too long', touchDuration)
          return
        }
        if (this.showFullscreen) {
          // Touch start higher than touchend
          if (touchDistanceY > 100) {
            this.collapseFullscreen()
          }
        } else if (touchDistanceY < -100) {
          this.expandToFullscreen()
        }
      }
    },
    touchcancel() {
      // The system took over the touch (e.g. back gesture), drop the drag without seeking
      this.touchStartTime = 0
      this.touchStartY = 0
      if (!this.isDraggingCursor) return
      this.isDraggingCursor = false
      this.updateTimestamp()
      this.updateTrack()
    },
    touchmove(e) {
      if (!this.isDraggingCursor || !e.touches) return

      const distanceMoved = e.touches[0].pageX - this.draggingTouchStartX
      let duration = this.totalDuration
      let minTime = 0
      let maxTime = duration
      if (this.playerSettings.useChapterTrack && this.currentChapter) {
        duration = this.currentChapterDuration
        minTime = this.currentChapter.start
        maxTime = minTime + duration
      }

      const trackWidth = this.$refs.track?.clientWidth || this.trackWidth
      const timePerPixel = duration / trackWidth
      const newTime = this.draggingTouchStartTime + timePerPixel * distanceMoved
      this.draggingCurrentTime = Math.min(maxTime, Math.max(minTime, newTime))

      this.updateTimestamp()
      this.updateTrack()
    },
    async clickMenuAction(action) {
      await this.$hapticsImpact()
      this.showMoreMenuDialog = false
      this.$nextTick(() => {
        if (action === 'history') {
          this.$router.push(`/media/${this.mediaId}/history?title=${this.title}`)
          this.showFullscreen = false
        } else if (action === 'scale_elapsed_time') {
          this.playerSettings.scaleElapsedTimeBySpeed = !this.playerSettings.scaleElapsedTimeBySpeed
          this.updateTimestamp()
          this.savePlayerSettings()
        } else if (action === 'lock') {
          this.playerSettings.lockUi = !this.playerSettings.lockUi
          this.savePlayerSettings()
        } else if (action === 'chapter_track') {
          this.playerSettings.useChapterTrack = !this.playerSettings.useChapterTrack
          this.playerSettings.useTotalTrack = !this.playerSettings.useChapterTrack || this.playerSettings.useTotalTrack

          this.updateTimestamp()
          this.updateTrack()
          this.updateReadyTrack()
          this.updateUseChapterTrack()
          this.savePlayerSettings()
        } else if (action === 'total_track') {
          this.playerSettings.useTotalTrack = !this.playerSettings.useTotalTrack
          this.playerSettings.useChapterTrack = !this.playerSettings.useTotalTrack || this.playerSettings.useChapterTrack

          this.updateTimestamp()
          this.updateTrack()
          this.updateReadyTrack()
          this.updateUseChapterTrack()
          this.savePlayerSettings()
        } else if (action === 'close') {
          this.closePlayback()
        }
      })
    },
    updateUseChapterTrack() {
      // Chapter track in NowPlaying only supported on iOS for now
      if (this.$platform === 'ios') {
        AbsAudioPlayer.setChapterTrack({ enabled: this.playerSettings.useChapterTrack })
      }
    },
    forceCloseDropdownMenu() {
      if (this.$refs.dropdownMenu && this.$refs.dropdownMenu.closeMenu) {
        this.$refs.dropdownMenu.closeMenu()
      }
    },
    closePlayback() {
      this.endPlayback()
      AbsAudioPlayer.closePlayback()
    },
    endPlayback() {
      this.$store.commit('setPlaybackSession', null)
      this.$store.commit('setPlayerCurrentTime', 0)
      this.showFullscreen = false
      this.isEnded = false
      this.isLoading = false
      this.playbackSession = null
    },
    async loadPlayerSettings() {
      const savedPlayerSettings = await this.$localStore.getPlayerSettings()
      if (!savedPlayerSettings) {
        // In 0.9.72-beta 'useChapterTrack', 'useTotalTrack' and 'playerLock' was replaced with 'playerSettings' JSON object
        // Check if this old key was set and if so migrate them over to 'playerSettings'
        const chapterTrackPref = await this.$localStore.getPreferenceByKey('useChapterTrack')
        if (chapterTrackPref) {
          this.playerSettings.useChapterTrack = chapterTrackPref === '1'
          const totalTrackPref = await this.$localStore.getPreferenceByKey('useTotalTrack')
          this.playerSettings.useTotalTrack = totalTrackPref === '1'
          const playerLockPref = await this.$localStore.getPreferenceByKey('playerLock')
          this.playerSettings.lockUi = playerLockPref === '1'
        }
        this.savePlayerSettings()
      } else {
        this.playerSettings.useChapterTrack = !!savedPlayerSettings.useChapterTrack
        this.playerSettings.useTotalTrack = !!savedPlayerSettings.useTotalTrack
        this.playerSettings.lockUi = !!savedPlayerSettings.lockUi
        this.playerSettings.scaleElapsedTimeBySpeed = !!savedPlayerSettings.scaleElapsedTimeBySpeed
      }
    },
    savePlayerSettings() {
      return this.$localStore.setPlayerSettings({ ...this.playerSettings })
    },
    //
    // Listeners from audio AbsAudioPlayer
    //
    onPlayingUpdate(data) {
      console.log('onPlayingUpdate', JSON.stringify(data))
      this.isPlaying = !!data.value
      this.$store.commit('setPlayerPlaying', this.isPlaying)
      if (this.isPlaying) {
        this.startPlayInterval()
      } else {
        this.stopPlayInterval()
      }
    },
    onMetadata(data) {
      console.log('onMetadata', JSON.stringify(data))
      this.totalDuration = Number(data.duration.toFixed(2))
      this.currentTime = Number(data.currentTime.toFixed(2))

      // Done loading
      if (data.playerState !== 'BUFFERING' && data.playerState !== 'IDLE') {
        this.isLoading = false
      }

      if (data.playerState === 'ENDED') {
        console.log('[AudioPlayer] Playback ended')
      }
      this.isEnded = data.playerState === 'ENDED'

      console.log('received metadata update', data)

      this.timeupdate()
    },
    // When a playback session is started the native android/ios will send the session
    onPlaybackSession(playbackSession) {
      console.log('onPlaybackSession received', JSON.stringify(playbackSession))
      this.playbackSession = playbackSession

      this.isEnded = false
      this.isLoading = true
      this.syncStatus = 0
      this.$store.commit('setPlaybackSession', this.playbackSession)

      // Set track width
      this.$nextTick(() => {
        if (this.titleMarquee) this.titleMarquee.reset()
        this.titleMarquee = new WrappingMarquee(this.$refs.titlewrapper)
        this.titleMarquee.init(this.title)

        this.measureAndUpdateTrackWidth()
      })
    },
    onPlaybackClosed() {
      this.endPlayback()
    },
    onPlaybackFailed(data) {
      console.log('Received onPlaybackFailed evt')
      var errorMessage = data.value || 'Unknown Error'
      this.$toast.error(`Playback Failed: ${errorMessage}`)
      this.endPlayback()
    },
    onPlaybackSpeedChanged(data) {
      if (!data.value || isNaN(data.value)) return
      this.currentPlaybackRate = Number(data.value)
      this.updateTimestamp()
    },
    async init() {
      await this.loadPlayerSettings()

      AbsAudioPlayer.addListener('onPlaybackSession', this.onPlaybackSession)
      AbsAudioPlayer.addListener('onPlaybackClosed', this.onPlaybackClosed)
      AbsAudioPlayer.addListener('onPlaybackFailed', this.onPlaybackFailed)
      AbsAudioPlayer.addListener('onPlayingUpdate', this.onPlayingUpdate)
      AbsAudioPlayer.addListener('onMetadata', this.onMetadata)
      AbsAudioPlayer.addListener('onProgressSyncFailing', this.showProgressSyncIsFailing)
      AbsAudioPlayer.addListener('onProgressSyncSuccess', this.showProgressSyncSuccess)
      AbsAudioPlayer.addListener('onPlaybackSpeedChanged', this.onPlaybackSpeedChanged)
    },
    async screenOrientationChange() {
      if (this.isRefreshingUI) return
      this.isRefreshingUI = true
      const windowWidth = window.innerWidth
      this.refreshUI()

      // Window width does not always change right away. Wait up to 250ms for a change.
      // iPhone 10 on iOS 16 took between 100 - 200ms to update when going from portrait to landscape
      //   but landscape to portrait was immediate
      for (let i = 0; i < 5; i++) {
        await new Promise((resolve) => setTimeout(resolve, 50))
        if (window.innerWidth !== windowWidth) {
          this.refreshUI()
          break
        }
      }

      // playerContainer width transition is 150ms, remeasure after layout settles
      await new Promise((resolve) => setTimeout(resolve, 200))
      this.refreshUI()

      this.isRefreshingUI = false
    },
    getCoverRect() {
      // The cover can be fitted inside a larger wrapper, so work out where the picture itself sits
      const wrapper = this.$el?.querySelector?.('.cover-wrapper')
      if (!wrapper) return null
      const box = wrapper.getBoundingClientRect()
      if (!box.width || !box.height) return null
      const ratio = this.bookCoverAspectRatio || 1
      const width = Math.min(box.width, box.height / ratio)
      const height = width * ratio
      return { left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, width, height }
    },
    async animateCoverTravel() {
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
      this.finishCoverTravel?.()

      const wrapper = this.$el?.querySelector?.('.cover-wrapper')
      const src = wrapper?.querySelector('img')?.src
      const from = this.getCoverRect()
      if (!src || !from) return

      await this.$nextTick()
      const to = this.getCoverRect()
      if (!to) return

      // Fly a copy of the cover at its larger size so it stays sharp, while the real one waits underneath
      const large = from.width > to.width ? from : to
      const ghost = document.createElement('img')
      ghost.src = src
      ghost.className = 'player-cover-ghost'
      ghost.style.left = large.left + 'px'
      ghost.style.top = large.top + 'px'
      ghost.style.width = large.width + 'px'
      ghost.style.height = large.height + 'px'
      document.body.appendChild(ghost)
      wrapper.style.visibility = 'hidden'

      const place = (rect) => `translate(${rect.left - large.left}px, ${rect.top - large.top}px) scale(${rect.width / large.width})`
      const travel = ghost.animate([{ transform: place(from) }, { transform: place(to) }], { duration: 280, easing: 'cubic-bezier(0.2, 0, 0, 1)' })

      this.finishCoverTravel = () => {
        ghost.remove()
        wrapper.style.visibility = ''
        this.finishCoverTravel = null
      }
      travel.onfinish = () => this.finishCoverTravel?.()

      // Everything else fades in at its new position
      this.$el.querySelectorAll('.title-author-texts, #playerContent, .total-track').forEach((el) => {
        el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 60, easing: 'ease-out', fill: 'backwards' })
      })
    },
    measureAndUpdateTrackWidth() {
      if (!this.$refs.track) {
        console.error('Track not loaded', this.$refs)
        return
      }
      this.trackWidth = this.$refs.track.clientWidth
      this.updateTrack()
      this.updateReadyTrack()
    },
    refreshUI() {
      this.updateScreenSize()
      this.$nextTick(() => {
        this.measureAndUpdateTrackWidth()
      })
    },
    updateScreenSize() {
      setTimeout(() => {
        if (this.titleMarquee) this.titleMarquee.init(this.title)
      }, 500)

      this.windowHeight = window.innerHeight
      this.windowWidth = window.innerWidth
      const coverHeight = this.fullscreenBookCoverWidth * this.bookCoverAspectRatio
      const coverImageWidthCollapsed = 48 / this.bookCoverAspectRatio
      const titleAuthorLeftOffsetCollapsed = 24 + coverImageWidthCollapsed
      const titleAuthorWidthCollapsed = this.$store.getters['globals/getContentWidth'] - 140 - titleAuthorLeftOffsetCollapsed - 8

      document.documentElement.style.setProperty('--cover-image-width', this.fullscreenBookCoverWidth + 'px')
      document.documentElement.style.setProperty('--cover-image-height', coverHeight + 'px')
      document.documentElement.style.setProperty('--cover-image-width-collapsed', coverImageWidthCollapsed + 'px')
      document.documentElement.style.setProperty('--cover-image-height-collapsed', 48 + 'px')
      document.documentElement.style.setProperty('--title-author-left-offset-collapsed', titleAuthorLeftOffsetCollapsed + 'px')
      document.documentElement.style.setProperty('--title-author-width-collapsed', titleAuthorWidthCollapsed + 'px')
    },
    minimizePlayerEvt() {
      this.collapseFullscreen()
    },
    showProgressSyncIsFailing() {
      this.syncStatus = this.$constants.SyncStatus.FAILED
    },
    showProgressSyncSuccess() {
      this.syncStatus = this.$constants.SyncStatus.SUCCESS
    }
  },
  mounted() {
    this.updateScreenSize()
    if (screen.orientation) {
      // Not available on ios
      screen.orientation.addEventListener('change', this.screenOrientationChange)
    } else {
      document.addEventListener('orientationchange', this.screenOrientationChange)
    }
    window.addEventListener('resize', this.screenOrientationChange)

    this.$eventBus.$on('minimize-player', this.minimizePlayerEvt)
    this.$eventBus.$on('expand-player', this.expandToFullscreen)
    document.body.addEventListener('touchstart', this.touchstart, { passive: false })
    document.body.addEventListener('touchend', this.touchend)
    document.body.addEventListener('touchcancel', this.touchcancel)
    document.body.addEventListener('touchmove', this.touchmove)
    this.$nextTick(this.init)
  },
  beforeDestroy() {
    this.finishCoverTravel?.()
    if (screen.orientation) {
      // Not available on ios
      screen.orientation.removeEventListener('change', this.screenOrientationChange)
    } else {
      document.removeEventListener('orientationchange', this.screenOrientationChange)
    }
    window.removeEventListener('resize', this.screenOrientationChange)

    if (this.playbackSession) {
      console.log('[AudioPlayer] Before destroy closing playback')
      this.closePlayback()
    }

    this.forceCloseDropdownMenu()
    this.$eventBus.$off('minimize-player', this.minimizePlayerEvt)
    this.$eventBus.$off('expand-player', this.expandToFullscreen)
    document.body.removeEventListener('touchstart', this.touchstart)
    document.body.removeEventListener('touchend', this.touchend)
    document.body.removeEventListener('touchcancel', this.touchcancel)
    document.body.removeEventListener('touchmove', this.touchmove)

    if (AbsAudioPlayer.removeAllListeners) {
      AbsAudioPlayer.removeAllListeners()
    }
    clearInterval(this.playInterval)
  }
}
</script>

<style>
:root {
  --cover-image-width: 0px;
  --cover-image-height: 0px;
  --cover-image-width-collapsed: 48px;
  --cover-image-height-collapsed: 48px;
  --title-author-left-offset-collapsed: 80px;
  --title-author-width-collapsed: 40%;
}

.playerContainer {
  height: var(--mini-player-height);
}
.fullscreen .playerContainer {
  height: 212px;
}
@media (orientation: landscape), (min-width: 600px) {
  .fullscreen .playerContainer {
    width: 50%;
    left: 50%;
  }
}
#streamContainer:not(.fullscreen) {
  left: var(--shell-left);
  height: calc(100vh - env(safe-area-inset-top) - var(--shell-bottom));
  min-height: 0;
  max-height: calc(100vh - env(safe-area-inset-top) - var(--shell-bottom));
}
#playerContent {
  box-shadow: 0px -8px 8px #11111155;
}
.fullscreen #playerContent {
  box-shadow: none;
}

/* Mini player: slim progress line along the top edge */
#streamContainer:not(.fullscreen) #playerContent {
  padding: 0;
  box-shadow: none;
  border-top: 1px solid rgb(var(--color-border) / 0.5);
}
#streamContainer:not(.fullscreen) #playerTrack {
  top: 0;
  bottom: unset;
  padding: 0;
}
#streamContainer:not(.fullscreen) #playerTrack > .flex {
  display: none;
}
#streamContainer:not(.fullscreen) #playerTrack [class*='h-1.5'] {
  height: 3px;
  border-radius: 0;
}
.fullscreen .title-text {
  font-family: 'Literata', Georgia, serif;
  font-weight: 500;
}
.player-overlay-enter-active,
.player-overlay-leave-active {
  transition: opacity 0.2s ease;
}
.player-overlay-enter,
.player-overlay-leave-to {
  opacity: 0;
}
.player-cover-ghost {
  position: fixed;
  z-index: 60;
  transform-origin: top left;
  pointer-events: none;
  border-radius: 16px;
  box-shadow: 0 8px 24px #00000066;
}
.player-action {
  width: 48px;
  height: 48px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.player-bookmark-mark {
  position: absolute;
  top: -7px;
  width: 6px;
  height: 6px;
  margin-left: -3px;
  border-radius: 50%;
  background-color: rgb(var(--color-brass));
  pointer-events: none;
}
.player-track-cursor {
  position: absolute;
  top: 50%;
  width: 48px;
  height: 48px;
  margin-top: -24px;
  pointer-events: auto;
  touch-action: none;
}
.player-track-thumb {
  position: absolute;
  top: 16px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  box-shadow: 0 1px 4px #00000080;
  pointer-events: none;
  transition: transform 0.15s ease;
}
.player-track-thumb.is-dragging {
  transform: scale(1.4);
}
.player-chapters-pane {
  left: 25px;
  top: 50px;
  width: calc(50% - 25px);
  height: calc(100% - 85px);
}
@media (orientation: portrait) and (min-width: 600px) {
  .player-chapters-pane {
    width: calc(50% - 41px);
  }
}
.posture-book .player-chapters-pane {
  width: calc(var(--fold-left) - 41px);
}

#playerTrack {
  bottom: 35px;
  max-width: 100%;
}
.fullscreen #playerTrack {
  bottom: unset;
}

.cover-wrapper {
  bottom: 12px;
  left: 12px;
  height: var(--cover-image-height-collapsed);
  width: var(--cover-image-width-collapsed);
  transform-origin: left bottom;
  border-radius: 3px;
  overflow: hidden;
}
@media (orientation: landscape), (min-width: 600px) {
  .fullscreen .cover-wrapper {
    left: 25px !important;
    top: 50px;
    width: calc(50% - 25px) !important;
    height: calc(100% - 85px) !important;
  }
  .fullscreen .cover-wrapper > div > div {
    width: 100% !important;
    height: 100% !important;
    max-width: 100% !important;
    max-height: 100% !important;
  }
  .fullscreen .cover-wrapper > div > div > div {
    background-color: transparent;
  }
  .fullscreen .cover-wrapper img {
    object-fit: contain;
  }
}

.total-track {
  bottom: 227px;
  left: 0;
  right: 0;
}
@media (orientation: landscape), (min-width: 600px) {
  .fullscreen .total-track {
    left: 50%;
    width: 50%;
  }
}

@media (orientation: landscape), (min-width: 600px) {
  .fullscreen .title-author-texts {
    left: 50% !important;
    width: 50% !important;
    padding-left: 16px;
    padding-right: 16px;
  }
}
.title-author-texts {
  transform-origin: left bottom;

  width: var(--title-author-width-collapsed);
  bottom: 16px;
  left: var(--title-author-left-offset-collapsed);
  text-align: left;
}
.title-author-texts .title-text {
  font-size: 0.85rem;
  line-height: 1.5;
}
@media (orientation: landscape), (min-width: 600px) {
  .fullscreen .title-author-texts .title-text {
    font-size: larger !important;
  }
}
.title-author-texts .author-text {
  font-size: 0.75rem;
  line-height: 1.2;
}
@media (orientation: landscape), (min-width: 600px) {
  .fullscreen .title-author-texts .author-text {
    font-size: inherit !important;
  }
}

.fullscreen .title-author-texts {
  bottom: max(calc(50% - var(--cover-image-height) / 2 + 62px), 264px);
  width: 80%;
  left: 10%;
  text-align: center;
  padding-bottom: calc(((260px - var(--cover-image-height)) / 260) * 40);
  pointer-events: auto;
}
.fullscreen .title-author-texts .title-text {
  font-size: clamp(0.8rem, calc(var(--cover-image-height) / 260 * 20), 1.3rem);
}
.fullscreen .title-author-texts .author-text {
  font-size: clamp(0.6rem, calc(var(--cover-image-height) / 260 * 16), 1rem);
}

#playerControls {
  width: 140px;
  padding-right: 12px;
  bottom: 16px;
}
#playerControls .jump-icon {
  margin: 0px 0px;
  font-size: 1.6rem;
}
#playerControls .jump-label {
  margin-top: 2px;
}
#playerControls .play-btn {
  height: 40px;
  width: 40px;
  min-width: 40px;
  min-height: 40px;
  margin: 0px 7px;
}
#playerControls .play-btn .material-symbols {
  font-size: 1.5rem;
}

.fullscreen .cover-wrapper {
  margin: 0 auto;
  height: var(--cover-image-height);
  width: var(--cover-image-width);
  left: calc(50% - (calc(var(--cover-image-width)) / 2));
  bottom: calc(50% + 132px - (calc(var(--cover-image-height)) / 2));
  border-radius: 16px;
  overflow: hidden;
}

.fullscreen #playerControls {
  width: 100%;
  padding-left: 24px;
  padding-right: 24px;
  bottom: 82px;
  left: 0;
}
.fullscreen #playerControls .jump-icon {
  font-size: 2.4rem;
}
.fullscreen #playerControls .next-icon {
  font-size: 2rem;
}
.fullscreen #playerControls .play-btn {
  height: 65px;
  width: 65px;
  min-width: 65px;
  min-height: 65px;
}
.fullscreen #playerControls .play-btn .material-symbols {
  font-size: 2.1rem;
}

/* Device held upright with the hinge running down the middle: leave a gutter for the crease */
@media (orientation: portrait) and (min-width: 600px) {
  .fullscreen .cover-wrapper {
    width: calc(50% - 41px) !important;
  }
}

/* Half open with a vertical hinge: cover on the left page, everything else on the right */
.posture-book .fullscreen .cover-wrapper {
  width: calc(var(--fold-left) - 41px) !important;
}
.posture-book .fullscreen .playerContainer,
.posture-book .fullscreen .total-track {
  left: var(--fold-right);
  width: calc(100% - var(--fold-right));
}
.posture-book .fullscreen .title-author-texts {
  left: var(--fold-right) !important;
  width: calc(100% - var(--fold-right)) !important;
}

/* Half open with a horizontal hinge: cover and title stand up, controls lie flat */
.posture-tabletop .fullscreen .cover-wrapper {
  left: 76px !important;
  top: 16px;
  bottom: auto;
  width: calc(var(--fold-top) - 32px) !important;
  height: calc(var(--fold-top) - 32px) !important;
}
.posture-tabletop .fullscreen .title-author-texts {
  left: calc(var(--fold-top) + 44px) !important;
  width: calc(100% - var(--fold-top) - 44px) !important;
  top: 0;
  bottom: auto;
  height: var(--fold-top);
  padding-bottom: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  /* This block fills the upper half to center its text, so only the text can take taps */
  pointer-events: none;
}
.posture-tabletop .fullscreen .title-author-texts > * {
  pointer-events: auto;
}
/* Read from a distance when the device is standing on a table */
.posture-tabletop .fullscreen .title-author-texts .title-text {
  font-size: 1.6rem !important;
}
.posture-tabletop .fullscreen .title-author-texts .author-text {
  font-size: 1.15rem !important;
}
.posture-tabletop .fullscreen .playerContainer,
.posture-tabletop .fullscreen .total-track {
  left: 0;
  width: 100%;
}
</style>
