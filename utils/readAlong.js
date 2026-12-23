/**
 * Read-along sync between an audiobook (seconds) and an ebook (0..1 progress through the book).
 *
 * There is no word level alignment data, so chapters are used as anchors:
 *  1. Audio chapters and ebook table of contents entries are aligned by title / chapter number
 *     with a monotonic dynamic-programming alignment (like a diff).
 *  2. Each matched chapter becomes a pair of anchors: chapter start and chapter end.
 *  3. Positions between anchors are interpolated linearly.
 * Accuracy within a chapter is usually within a page or two, which is enough for
 * "jump to where I'm listening", "play from this page" and automatic page turning.
 */

const NUMBER_WORDS = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10
}

const ROMAN = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 }

function romanToInt(str) {
  if (!/^[ivxlcdm]+$/.test(str)) return null
  let total = 0
  for (let i = 0; i < str.length; i++) {
    const v = ROMAN[str[i]]
    const next = ROMAN[str[i + 1]] || 0
    total += v < next ? -v : v
  }
  return total > 0 && total < 400 ? total : null
}

function wordsToInt(tokens) {
  let total = 0
  let used = 0
  for (const t of tokens) {
    if (t === 'and') {
      if (used) used++
      continue
    }
    if (t === 'hundred' && total) {
      total *= 100
      used++
      continue
    }
    if (NUMBER_WORDS[t] === undefined) break
    total += NUMBER_WORDS[t]
    used++
  }
  return used ? { value: total, used } : null
}

function clean(str) {
  return String(str || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/-/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const PREFIX = /^(chapter|chap|ch|part|book|section|kapitel|chapitre|capitulo|capitolo)\b\s*/

/**
 * Split a chapter title into a chapter number (if any) and its remaining words
 * "Chapter 3: The Boy Who Lived" -> { num: 3, text: 'the boy who lived' }
 * "Twenty-One" -> { num: 21, text: '' }, "Prologue" -> { num: null, text: 'prologue' }
 */
export function parseChapterTitle(title) {
  let t = clean(title)
  let num = null
  let hadPrefix = false
  if (PREFIX.test(t)) {
    hadPrefix = true
    t = t.replace(PREFIX, '')
  }
  const tokens = t.split(' ').filter(Boolean)
  if (tokens.length) {
    if (/^\d+$/.test(tokens[0])) {
      num = Number(tokens[0])
      tokens.shift()
    } else {
      const words = wordsToInt(tokens)
      if (words) {
        num = words.value
        tokens.splice(0, words.used)
      } else if (hadPrefix || tokens.length === 1) {
        const roman = romanToInt(tokens[0])
        if (roman !== null) {
          num = roman
          tokens.shift()
        }
      }
    }
  }
  // "Part One" / "Book 2" are a different numbering than chapters: keep them as text
  const prefixWord = clean(title).split(' ')[0]
  if (hadPrefix && ['part', 'book', 'section'].includes(prefixWord) && num !== null) {
    return { num: null, text: `${prefixWord} ${num} ${tokens.join(' ')}`.trim() }
  }
  return { num, text: tokens.join(' ') }
}

function tokenSimilarity(a, b) {
  if (!a || !b) return 0
  const sa = new Set(a.split(' '))
  const sb = new Set(b.split(' '))
  let inter = 0
  sa.forEach((t) => sb.has(t) && inter++)
  return inter / (sa.size + sb.size - inter)
}

function matchScore(a, b) {
  let score = 0
  const textA = a.text
  const textB = b.text
  if (textA && textB) {
    if (textA === textB) score += 3
    else {
      const sim = tokenSimilarity(textA, textB)
      if (sim >= 0.6) score += 2
      else if (a.num === null || b.num === null) return 0 // different titles and no numbers to rely on
    }
  }
  if (a.num !== null && b.num !== null) {
    if (a.num === b.num) score += 2
    else return 0
  }
  return score
}

/**
 * Monotonic alignment maximizing total match score
 * @returns {Array<[number, number]>} index pairs [audioIndex, ebookIndex]
 */
function alignChapters(audio, ebook) {
  const n = audio.length
  const m = ebook.length
  if (!n || !m || n * m > 250000) return []
  const dp = Array.from({ length: n + 1 }, () => new Float64Array(m + 1))
  const scores = audio.map((a) => ebook.map((e) => matchScore(a, e)))
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const s = scores[i - 1][j - 1]
      dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1], s > 0 ? dp[i - 1][j - 1] + s : -1)
    }
  }
  const pairs = []
  let i = n
  let j = m
  while (i > 0 && j > 0) {
    const s = scores[i - 1][j - 1]
    if (s > 0 && dp[i][j] === dp[i - 1][j - 1] + s) {
      pairs.push([i - 1, j - 1])
      i--
      j--
    } else if (dp[i][j] === dp[i - 1][j]) i--
    else j--
  }
  return pairs.reverse()
}

/**
 * @param {Object} opts
 * @param {Array<{title: string, start: number, end: number}>} opts.audioChapters
 * @param {Array<{label: string, percentage: number}>} opts.ebookChapters - sorted by percentage
 * @param {number} opts.duration - audiobook duration in seconds
 */
export function buildSyncMap({ audioChapters, ebookChapters, duration }) {
  duration = Number(duration) || 0
  const audio = (audioChapters || []).map((c) => ({ ...parseChapterTitle(c.title), start: Number(c.start), end: Number(c.end) }))
  const ebook = (ebookChapters || [])
    .filter((c) => !isNaN(c.percentage))
    .map((c) => ({ ...parseChapterTitle(c.label), percentage: c.percentage }))
    .sort((a, b) => a.percentage - b.percentage)

  const pairs = alignChapters(audio, ebook)

  let anchors = [{ t: 0, p: 0 }]
  pairs.forEach(([ai, ei]) => {
    const a = audio[ai]
    const e = ebook[ei]
    anchors.push({ t: a.start, p: e.percentage })
    const nextEbook = ebook.slice(ei + 1).find((x) => x.percentage > e.percentage)
    if (nextEbook && a.end > a.start) anchors.push({ t: a.end, p: nextEbook.percentage })
  })
  if (duration) anchors.push({ t: duration, p: 1 })

  // Keep anchors strictly increasing in time and non-decreasing in progress
  anchors.sort((a, b) => a.t - b.t)
  const clean = []
  for (const anchor of anchors) {
    const prev = clean[clean.length - 1]
    if (prev && (anchor.t <= prev.t || anchor.p < prev.p)) continue
    clean.push(anchor)
  }
  if (clean.length < 2) clean.push({ t: duration || 1, p: 1 })

  const audioToEbook = (time) => {
    const t = Math.max(0, Number(time) || 0)
    for (let i = 1; i < clean.length; i++) {
      const a = clean[i - 1]
      const b = clean[i]
      if (t <= b.t) return a.p + ((t - a.t) / (b.t - a.t || 1)) * (b.p - a.p)
    }
    return clean[clean.length - 1].p
  }

  const ebookToAudio = (percentage) => {
    const p = Math.min(1, Math.max(0, Number(percentage) || 0))
    for (let i = 1; i < clean.length; i++) {
      const a = clean[i - 1]
      const b = clean[i]
      if (p <= b.p) {
        if (b.p === a.p) return a.t
        return a.t + ((p - a.p) / (b.p - a.p)) * (b.t - a.t)
      }
    }
    return clean[clean.length - 1].t
  }

  return {
    anchors: clean,
    matchedChapters: pairs.length,
    // "chapters" when titles lined up, otherwise a plain proportional estimate
    quality: pairs.length >= 2 ? 'chapters' : 'estimate',
    audioToEbook,
    ebookToAudio
  }
}

//
// Anchors computed while reading are remembered per ebook/audiobook pair so that the item page
// can translate "read up to 42%" into an audio position without opening the ebook.
//
const ANCHORS_KEY = 'readAlongAnchors'

function readAnchorStore() {
  try {
    return JSON.parse(localStorage.getItem(ANCHORS_KEY) || '{}') || {}
  } catch (error) {
    return {}
  }
}

export function saveSyncAnchors(ebookItemId, audioItemId, anchors) {
  if (!ebookItemId || !audioItemId || !anchors?.length) return
  const store = readAnchorStore()
  store[`${ebookItemId}|${audioItemId}`] = { anchors: anchors.map((a) => [Math.round(a.t * 10) / 10, Math.round(a.p * 100000) / 100000]), savedAt: Date.now() }
  // Keep the 100 most recent pairs
  const keys = Object.keys(store).sort((a, b) => store[b].savedAt - store[a].savedAt)
  keys.slice(100).forEach((k) => delete store[k])
  try {
    localStorage.setItem(ANCHORS_KEY, JSON.stringify(store))
  } catch (error) {
    console.warn('[readAlong] Failed to save anchors', error)
  }
}

/**
 * Sync map from remembered anchors, or a proportional estimate when the pair was never opened in the reader
 * @returns {{audioToEbook: Function, ebookToAudio: Function, quality: string}}
 */
export function loadSyncMap(ebookItemId, audioItemId, duration) {
  const entry = readAnchorStore()[`${ebookItemId}|${audioItemId}`]
  if (entry?.anchors?.length >= 2) {
    const anchors = entry.anchors.map(([t, p]) => ({ t, p }))
    const map = buildSyncMap({ audioChapters: [], ebookChapters: [], duration: 0 })
    // Reuse the interpolation of buildSyncMap with the stored anchors
    const interp = (list, x, from, to) => {
      for (let i = 1; i < list.length; i++) {
        const a = list[i - 1]
        const b = list[i]
        if (x <= b[from]) {
          if (b[from] === a[from]) return a[to]
          return a[to] + ((x - a[from]) / (b[from] - a[from])) * (b[to] - a[to])
        }
      }
      return list[list.length - 1][to]
    }
    return {
      ...map,
      anchors,
      quality: 'chapters',
      audioToEbook: (t) => interp(anchors, Math.max(0, t), 't', 'p'),
      ebookToAudio: (p) => interp(anchors, Math.min(1, Math.max(0, p)), 'p', 't')
    }
  }
  return buildSyncMap({ audioChapters: [], ebookChapters: [], duration })
}
