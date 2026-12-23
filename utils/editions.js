/**
 * Linked editions: an ebook and an audiobook of the same book that live as separate library items
 * (often in different libraries). Items are matched on normalized title + author, and the user can
 * link or unlink items by hand. Manual choices are stored on this device.
 */

const MANUAL_KEY = 'linkedEditions'

const ARTICLES = /^(the|a|an|le|la|les|el|los|las|der|die|das|il|lo)\s+/
const EDITION_NOISE = /\b(unabridged|abridged|audiobook|audio book|ebook|e book|epub|a novel|novel|dramatized adaptation|dramatised adaptation|full cast|full cast edition|special edition|deluxe edition|anniversary edition|illustrated edition|annotated edition|edition)\b/g

export function stripDiacritics(str) {
  return String(str || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
}

function cleanText(str) {
  return stripDiacritics(str)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[’'`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Title without bracketed notes, edition words and leading article */
export function normalizeTitle(title) {
  let t = stripDiacritics(title).toLowerCase()
  t = t.replace(/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g, ' ')
  t = cleanText(t)
  t = t.replace(EDITION_NOISE, ' ').replace(/\s+/g, ' ').trim()
  t = t.replace(ARTICLES, '')
  return t
}

/** Title with any subtitle (": ..." or " - ...") removed */
export function normalizeMainTitle(title) {
  const main = String(title || '').split(/\s*[:：]\s+|\s+[-–—]\s+/)[0]
  return normalizeTitle(main)
}

export function titlesMatch(a, b) {
  if (!a || !b) return false
  const na = normalizeTitle(a)
  const nb = normalizeTitle(b)
  if (!na || !nb) return false
  if (na === nb) return true
  // "Dune" vs "Dune: Deluxe Edition" - only one side may drop a subtitle,
  // so "Star Wars: A" never matches "Star Wars: B"
  return normalizeMainTitle(a) === nb || na === normalizeMainTitle(b)
}

/** "Tolkien, J.R.R." and "J. R. R. Tolkien" both become { last: 'tolkien', first: 'j' } */
export function authorKey(name) {
  let n = stripDiacritics(name).toLowerCase().trim()
  if (!n) return null
  if (n.includes(',')) {
    const [last, first] = n.split(',', 2)
    n = `${first} ${last}`
  }
  const tokens = n
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter((t) => t && !['jr', 'sr', 'ii', 'iii', 'phd', 'md', 'dr'].includes(t))
  if (!tokens.length) return null
  return { last: tokens[tokens.length - 1], first: tokens.length > 1 ? tokens[0][0] : '' }
}

export function getAuthorNames(libraryItem) {
  const metadata = libraryItem?.media?.metadata || {}
  if (Array.isArray(metadata.authors) && metadata.authors.length) {
    return metadata.authors.map((a) => (typeof a === 'string' ? a : a.name)).filter(Boolean)
  }
  if (metadata.authorName) {
    return String(metadata.authorName)
      .split(/\s*(?:,(?=\s*[^,]+\s+[^,]+)|&|;|\band\b)\s*/)
      .filter(Boolean)
  }
  if (metadata.author) return [metadata.author]
  return []
}

export function authorsMatch(namesA, namesB) {
  // When either side has no author, fall back to title only
  if (!namesA?.length || !namesB?.length) return true
  const keysA = namesA.map(authorKey).filter(Boolean)
  const keysB = namesB.map(authorKey).filter(Boolean)
  return keysA.some((ka) => keysB.some((kb) => ka.last === kb.last && (!ka.first || !kb.first || ka.first === kb.first)))
}

export function getItemTitle(libraryItem) {
  return libraryItem?.media?.metadata?.title || ''
}

export function itemHasAudio(libraryItem) {
  const media = libraryItem?.media
  if (!media) return false
  return !!(media.numTracks || media.tracks?.length || media.audioFiles?.length || media.numAudioFiles)
}

export function itemHasEbook(libraryItem) {
  const media = libraryItem?.media
  if (!media) return false
  return !!(media.ebookFile || media.ebookFormat)
}

/** Are these two library items editions of the same book? */
export function isSameBook(itemA, itemB) {
  if (!itemA || !itemB) return false
  if (itemA.mediaType === 'podcast' || itemB.mediaType === 'podcast') return false
  return titlesMatch(getItemTitle(itemA), getItemTitle(itemB)) && authorsMatch(getAuthorNames(itemA), getAuthorNames(itemB))
}

/** Key used to group items of a library into editions */
export function editionGroupKey(title, authorNames) {
  const t = normalizeMainTitle(title)
  if (!t) return null
  const a = (authorNames || []).map(authorKey).filter(Boolean)[0]
  return `${t}|${a ? a.last : ''}`
}

//
// Manual links stored on this device
//
function readManual() {
  try {
    const parsed = JSON.parse(localStorage.getItem(MANUAL_KEY) || '{}')
    return { links: parsed.links || {}, unlinks: parsed.unlinks || {} }
  } catch (error) {
    return { links: {}, unlinks: {} }
  }
}

function writeManual(data) {
  localStorage.setItem(MANUAL_KEY, JSON.stringify(data))
}

function addPair(map, a, b) {
  map[a] = Array.from(new Set([...(map[a] || []), b]))
  map[b] = Array.from(new Set([...(map[b] || []), a]))
}

function removePair(map, a, b) {
  if (map[a]) map[a] = map[a].filter((id) => id !== b)
  if (map[b]) map[b] = map[b].filter((id) => id !== a)
  if (map[a] && !map[a].length) delete map[a]
  if (map[b] && !map[b].length) delete map[b]
}

export function getManualLinks(itemId) {
  return readManual().links[itemId] || []
}

export function getManualUnlinks(itemId) {
  return readManual().unlinks[itemId] || []
}

export function linkEditions(idA, idB) {
  const data = readManual()
  addPair(data.links, idA, idB)
  removePair(data.unlinks, idA, idB)
  writeManual(data)
}

export function unlinkEditions(idA, idB) {
  const data = readManual()
  removePair(data.links, idA, idB)
  addPair(data.unlinks, idA, idB)
  writeManual(data)
}
