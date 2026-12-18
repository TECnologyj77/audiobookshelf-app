<template>
  <!-- Compact dock under the book -->
  <div v-if="variant === 'dock'" class="reader-audio-dock relative" :style="{ backgroundColor: palette.surface, color: palette.fg }" @touchstart.stop @touchend.stop @mousedown.stop @mouseup.stop @click.stop>
    <div class="absolute top-0 left-0 right-0 h-0.5" :style="{ backgroundColor: palette.track }">
      <div class="h-full" :style="{ width: chapterProgress * 100 + '%', backgroundColor: palette.accent }" />
    </div>
    <div class="h-16 flex items-center pl-2 pr-1">
      <button type="button" class="flex items-center flex-grow min-w-0 text-left" @click="$emit('expand')">
        <div class="flex-none rounded overflow-hidden mr-2 shadow" :style="{ width: 46 / coverAspect + 'px', height: '46px' }">
          <covers-book-cover v-if="sessionLibraryItem || localCoverSrc" :library-item="sessionLibraryItem" :download-cover="localCoverSrc" :width="46 / coverAspect" :book-cover-aspect-ratio="coverAspect" raw />
        </div>
        <div class="min-w-0">
          <p class="text-sm font-medium truncate leading-tight">{{ chapterTitle || sessionTitle }}</p>
          <p class="text-xs truncate tabular-nums" :style="{ color: palette.muted }"><span v-if="isCompanionSession && syncMap && followAudio" class="material-symbols text-xs align-middle mr-0.5" :style="{ color: followSuspended ? palette.muted : palette.accent }">graphic_eq</span>{{ chapterTimeText }}</p>
        </div>
      </button>
      <button v-if="isCompanionSession && syncMap" type="button" class="reader-dock-btn" :aria-label="$strings.ButtonPlayFromHere" @click="$emit('play-from-page')">
        <span class="material-symbols text-2xl">my_location</span>
      </button>
      <button type="button" class="reader-dock-btn" :aria-label="getJumpLabel(jumpBackwardsTime)" @click="jumpBackward">
        <span class="material-symbols text-2xl">replay</span>
      </button>
      <button type="button" class="reader-dock-play" :style="{ backgroundColor: palette.accent, color: palette.onAccent }" :aria-label="isPlaying ? $strings.ButtonPause : $strings.ButtonPlay" @click="playPause">
        <span class="material-symbols text-3xl fill">{{ isPlaying ? 'pause' : 'play_arrow' }}</span>
      </button>
      <button type="button" class="reader-dock-btn" :aria-label="getJumpLabel(jumpForwardTime)" @click="jumpForward">
        <span class="material-symbols text-2xl">forward_media</span>
      </button>
      <button v-if="canSplit" type="button" class="reader-dock-btn" :aria-label="$strings.LabelSplitView" @click="$emit('open-split')">
        <span class="material-symbols text-2xl">vertical_split</span>
      </button>
    </div>
  </div>

  <!-- Full listening panel next to the book (split view) -->
  <div v-else class="reader-audio-panel h-full flex flex-col overflow-hidden" :style="{ backgroundColor: palette.surface, color: palette.fg }" @touchstart.stop @touchend.stop @mousedown.stop @mouseup.stop @click.stop>
    <div class="flex-none flex items-center h-12 px-2">
      <span class="material-symbols text-xl mx-2" :style="{ color: palette.accent }">headphones</span>
      <p class="text-sm font-semibold flex-grow truncate">{{ $strings.HeaderListenAlong }}</p>
      <button v-if="hasSession" type="button" class="reader-dock-btn" :aria-label="$strings.ButtonExpand" @click="$emit('expand')"><span class="material-symbols text-xl">open_in_full</span></button>
      <button type="button" class="reader-dock-btn" :aria-label="$strings.ButtonClose" @click="$emit('close-split')"><span class="material-symbols text-xl">close</span></button>
    </div>

    <div class="flex-grow overflow-y-auto px-5 pb-4">
      <div class="flex flex-col items-center pt-2">
        <div class="rounded-lg overflow-hidden shadow-xl" :style="{ width: panelCoverWidth + 'px', height: panelCoverWidth * coverAspect + 'px' }">
          <covers-book-cover v-if="panelLibraryItem || localCoverSrc" :library-item="panelLibraryItem" :download-cover="localCoverSrc" :width="panelCoverWidth" :book-cover-aspect-ratio="coverAspect" raw />
        </div>
        <p class="text-base font-semibold text-center mt-4 leading-snug line-clamp-2">{{ panelTitle }}</p>
        <p v-if="panelAuthor" class="text-xs text-center mt-0.5" :style="{ color: palette.muted }">{{ panelAuthor }}</p>
      </div>

      <template v-if="hasSession">
        <p class="text-sm text-center mt-4 truncate font-medium">{{ chapterTitle }}</p>
        <!-- chapter scrubber -->
        <div class="mt-2">
          <div ref="track" class="relative h-6 flex items-center" @click="seekFromTrack">
            <div class="absolute left-0 right-0 h-1 rounded-full" :style="{ backgroundColor: palette.track }" />
            <div class="absolute left-0 h-1 rounded-full" :style="{ width: chapterProgress * 100 + '%', backgroundColor: palette.accent }" />
            <div class="absolute w-3.5 h-3.5 rounded-full -ml-[7px] shadow" :style="{ left: chapterProgress * 100 + '%', backgroundColor: palette.accent }" />
          </div>
          <div class="flex justify-between text-xs tabular-nums" :style="{ color: palette.muted }">
            <span>{{ chapterElapsedText }}</span>
            <span>-{{ chapterRemainingText }}</span>
          </div>
        </div>

        <!-- transport -->
        <div class="flex items-center justify-between mt-3 max-w-[320px] mx-auto">
          <button type="button" class="reader-dock-btn" :disabled="!prevChapterStart && prevChapterStart !== 0" @click="previousChapter"><span class="material-symbols text-3xl">skip_previous</span></button>
          <button type="button" class="reader-dock-btn flex-col" @click="jumpBackward">
            <span class="material-symbols text-3xl leading-none">replay</span>
            <span class="text-[10px] leading-none">{{ getJumpLabel(jumpBackwardsTime) }}</span>
          </button>
          <button type="button" class="reader-panel-play" :style="{ backgroundColor: palette.accent, color: palette.onAccent }" @click="playPause">
            <span class="material-symbols text-4xl fill">{{ isPlaying ? 'pause' : 'play_arrow' }}</span>
          </button>
          <button type="button" class="reader-dock-btn flex-col" @click="jumpForward">
            <span class="material-symbols text-3xl leading-none">forward_media</span>
            <span class="text-[10px] leading-none">{{ getJumpLabel(jumpForwardTime) }}</span>
          </button>
          <button type="button" class="reader-dock-btn" :disabled="!nextChapter" @click="nextChapterClick"><span class="material-symbols text-3xl">skip_next</span></button>
        </div>

        <!-- speed -->
        <div class="flex justify-center mt-3 flex-wrap">
          <button v-for="rate in speedOptions" :key="rate" type="button" class="text-xs tabular-nums rounded-full px-2.5 py-1 m-0.5" :style="rate === playbackRate ? { backgroundColor: palette.accent, color: palette.onAccent } : { backgroundColor: palette.track }" @click="setSpeed(rate)">{{ rate }}x</button>
        </div>

        <!-- read along -->
        <div v-if="isCompanionSession && syncMap" class="mt-5 rounded-xl p-3" :style="{ backgroundColor: palette.track }">
          <div class="flex items-center">
            <span class="material-symbols text-xl mr-2" :style="{ color: palette.accent }">graphic_eq</span>
            <p class="text-sm font-medium flex-grow">{{ $strings.LabelFollowAlong }}</p>
            <ui-toggle-switch :value="followAudio" @input="$emit('toggle-follow')" />
          </div>
          <p class="text-xs mt-1 leading-snug" :style="{ color: palette.muted }">{{ syncMap.quality === 'chapters' ? $getString('MessageSyncedByChapters', [syncMap.matchedChapters || '']) : $strings.MessageSyncEstimated }}</p>
          <div class="flex mt-2 -mx-1">
            <button type="button" class="reader-panel-action" :style="{ borderColor: palette.border }" @click="$emit('play-from-page')"><span class="material-symbols text-lg mr-1">my_location</span>{{ $strings.ButtonPlayFromHere }}</button>
            <button type="button" class="reader-panel-action" :style="{ borderColor: palette.border }" @click="$emit('jump-to-narration')"><span class="material-symbols text-lg mr-1">menu_book</span>{{ $strings.ButtonGoToNarration }}</button>
          </div>
        </div>
        <div v-else-if="!isCompanionSession && companion" class="mt-5 rounded-xl p-3 text-xs leading-snug" :style="{ backgroundColor: palette.track, color: palette.muted }">
          {{ $strings.MessageDifferentBookPlaying }}
          <button type="button" class="block mt-2 font-semibold" :style="{ color: palette.accent }" @click="$emit('listen')">{{ $getString('ButtonListenToTitle', [companion.title]) }}</button>
        </div>

        <!-- chapters -->
        <div v-if="chapters.length" class="mt-5">
          <p class="text-xs uppercase tracking-wider mb-1" :style="{ color: palette.muted }">{{ $strings.LabelChapters }}</p>
          <button v-for="(chapter, index) in chapters" :key="index" :ref="currentChapterIndex === index ? 'currentChapterRow' : undefined" type="button" class="w-full flex items-center text-left py-2 px-2 rounded-lg" :style="currentChapterIndex === index ? { backgroundColor: palette.track } : {}" @click="seek(chapter.start)">
            <span v-if="currentChapterIndex === index" class="material-symbols text-base mr-1.5" :style="{ color: palette.accent }">{{ isPlaying ? 'graphic_eq' : 'pause' }}</span>
            <span class="text-sm flex-grow truncate" :class="currentChapterIndex === index ? 'font-medium' : ''">{{ chapter.title }}</span>
            <span class="text-xs tabular-nums pl-2" :style="{ color: palette.muted }">{{ $secondsToTimestamp(chapter.start) }}</span>
          </button>
        </div>
      </template>

      <!-- not listening yet -->
      <div v-else-if="companion" class="mt-6 flex flex-col items-center">
        <p class="text-sm text-center leading-snug mb-4" :style="{ color: palette.muted }">{{ $strings.MessageListenAlongIntro }}</p>
        <button type="button" class="reader-panel-cta" :style="{ backgroundColor: palette.accent, color: palette.onAccent }" :disabled="listenLoading" @click="$emit('listen')">
          <span class="material-symbols text-2xl mr-2 fill">{{ listenLoading ? 'hourglass_top' : 'play_arrow' }}</span
          >{{ $strings.ButtonStartListening }}
        </button>
      </div>
    </div>
  </div>
</template>

<script>
import { Capacitor } from '@capacitor/core'
import { AbsAudioPlayer } from '@/plugins/capacitor'
import jumpLabelMixin from '@/mixins/jumpLabel'
import { getAuthorNames } from '@/utils/editions'

export default {
  mixins: [jumpLabelMixin],
  props: {
    variant: {
      type: String,
      default: 'dock'
    },
    palette: {
      type: Object,
      default: () => ({})
    },
    companion: Object,
    isCompanionSession: Boolean,
    syncMap: Object,
    followAudio: Boolean,
    followSuspended: Boolean,
    canSplit: Boolean,
    listenLoading: Boolean
  },
  data() {
    return {
      speedOptions: [0.8, 1, 1.2, 1.5, 1.75, 2]
    }
  },
  watch: {
    currentChapterIndex() {
      if (this.variant !== 'panel') return
      this.$nextTick(() => {
        const row = this.$refs.currentChapterRow
        const el = Array.isArray(row) ? row[0] : row
        el?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
      })
    }
  },
  computed: {
    session() {
      return this.$store.state.currentPlaybackSession
    },
    hasSession() {
      return !!this.session
    },
    isPlaying() {
      return this.$store.state.playerIsPlaying
    },
    currentTime() {
      return this.$store.state.playerCurrentTime || this.session?.currentTime || 0
    },
    duration() {
      return this.session?.duration || 0
    },
    chapters() {
      return this.session?.chapters || []
    },
    playbackRate() {
      return this.$store.getters['user/getUserSetting']('playbackRate') || 1
    },
    jumpForwardTime() {
      return this.$store.getters['getJumpForwardTime']
    },
    jumpBackwardsTime() {
      return this.$store.getters['getJumpBackwardsTime']
    },
    coverAspect() {
      return this.$store.getters['libraries/getBookCoverAspectRatio'] || 1.6
    },
    sessionLibraryItem() {
      return this.session?.libraryItem || null
    },
    localCoverSrc() {
      const local = this.hasSession ? this.session.localLibraryItem : this.companion?.libraryItem?.isLocal ? this.companion.libraryItem : null
      return local?.coverContentUrl ? Capacitor.convertFileSrc(local.coverContentUrl) : null
    },
    sessionTitle() {
      return this.session?.displayTitle || ''
    },
    panelLibraryItem() {
      if (this.hasSession) return this.sessionLibraryItem
      const item = this.companion?.libraryItem
      return item && !item.isLocal ? item : null
    },
    panelTitle() {
      if (this.hasSession) return this.sessionTitle
      return this.companion?.title || ''
    },
    panelAuthor() {
      if (this.hasSession) return this.session.displayAuthor
      return getAuthorNames(this.companion?.libraryItem).join(', ')
    },
    panelCoverWidth() {
      return 150
    },
    currentChapterIndex() {
      const t = this.currentTime
      return this.chapters.findIndex((c) => Number(c.start) <= t + 0.01 && Number(c.end) > t + 0.01)
    },
    currentChapter() {
      return this.currentChapterIndex >= 0 ? this.chapters[this.currentChapterIndex] : null
    },
    chapterTitle() {
      return this.currentChapter?.title || ''
    },
    chapterStart() {
      return this.currentChapter ? Number(this.currentChapter.start) : 0
    },
    chapterEnd() {
      return this.currentChapter ? Number(this.currentChapter.end) : this.duration
    },
    chapterProgress() {
      const len = this.chapterEnd - this.chapterStart
      if (len <= 0) return 0
      return Math.min(1, Math.max(0, (this.currentTime - this.chapterStart) / len))
    },
    chapterElapsedText() {
      return this.$secondsToTimestamp(Math.max(0, this.currentTime - this.chapterStart) / this.playbackRate)
    },
    chapterRemainingText() {
      return this.$secondsToTimestamp(Math.max(0, this.chapterEnd - this.currentTime) / this.playbackRate)
    },
    chapterTimeText() {
      const left = this.$getString('LabelTimeLeftInChapter', [this.chapterRemainingText])
      return this.currentChapter ? left : this.$secondsToTimestamp(Math.max(0, this.duration - this.currentTime) / this.playbackRate)
    },
    nextChapter() {
      return this.chapters.find((c) => Number(c.start) > this.currentTime + 0.5) || null
    },
    prevChapterStart() {
      if (!this.currentChapter) return null
      // Restart the chapter unless we're within its first 4 seconds
      if (this.currentTime - this.chapterStart > 4) return this.chapterStart
      const prev = this.chapters[this.currentChapterIndex - 1]
      return prev ? Number(prev.start) : this.chapterStart
    }
  },
  methods: {
    async playPause() {
      await this.$hapticsImpact?.()
      AbsAudioPlayer.playPause()
    },
    jumpBackward() {
      AbsAudioPlayer.seekBackward({ value: this.jumpBackwardsTime })
    },
    jumpForward() {
      AbsAudioPlayer.seekForward({ value: this.jumpForwardTime })
    },
    seek(time) {
      AbsAudioPlayer.seek({ value: Number(time) })
      this.$store.commit('setPlayerCurrentTime', Number(time))
    },
    previousChapter() {
      if (this.prevChapterStart !== null) this.seek(this.prevChapterStart)
    },
    nextChapterClick() {
      if (this.nextChapter) this.seek(this.nextChapter.start)
    },
    seekFromTrack(e) {
      const rect = this.$refs.track?.getBoundingClientRect()
      if (!rect || !rect.width) return
      const p = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
      this.seek(this.chapterStart + p * (this.chapterEnd - this.chapterStart))
    },
    setSpeed(rate) {
      this.$eventBus.$emit('set-playback-speed', rate)
    }
  }
}
</script>

<style>
.reader-audio-dock {
  padding-bottom: env(safe-area-inset-bottom);
  box-shadow: 0 -2px 12px rgba(0, 0, 0, 0.18);
}
.reader-dock-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 42px;
  height: 42px;
  border-radius: 9999px;
  flex: none;
}
.reader-dock-btn:disabled {
  opacity: 0.3;
}
.reader-dock-btn:active {
  background-color: rgba(127, 127, 127, 0.2);
}
.reader-dock-play {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 46px;
  height: 46px;
  border-radius: 9999px;
  margin: 0 4px;
  flex: none;
}
.reader-panel-play {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 64px;
  height: 64px;
  border-radius: 9999px;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25);
}
.reader-panel-action {
  flex: 1 1 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 0.75rem;
  padding: 0.45rem 0.5rem;
  margin: 0 0.25rem;
  border-radius: 9999px;
  border-width: 1px;
  border-style: solid;
}
.reader-panel-cta {
  display: inline-flex;
  align-items: center;
  font-weight: 600;
  padding: 0.75rem 1.5rem;
  border-radius: 9999px;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25);
}
.reader-audio-panel {
  padding-bottom: env(safe-area-inset-bottom);
}
</style>
