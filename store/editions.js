import { isSameBook, itemHasAudio, itemHasEbook, getManualLinks, getManualUnlinks, getItemTitle, normalizeMainTitle, editionGroupKey, getAuthorNames, linkEditions, unlinkEditions } from '@/utils/editions'

const INDEX_STORAGE_KEY = 'editionsIndex'
const INDEX_MAX_AGE = 1000 * 60 * 60 * 12 // 12 hours
const INDEX_PAGE_SIZE = 2000
const INDEX_MAX_ITEMS = 40000

function serverItemIdOf(libraryItem, serverAddress) {
  if (!libraryItem) return null
  if (!libraryItem.isLocal) return libraryItem.id
  if (libraryItem.libraryItemId && libraryItem.serverAddress === serverAddress) return libraryItem.libraryItemId
  return null
}

function toEdition(libraryItem, localLibraryItem, manual) {
  return {
    id: libraryItem.id,
    libraryItem,
    localLibraryItem: localLibraryItem || null,
    hasAudio: itemHasAudio(libraryItem) || itemHasAudio(localLibraryItem),
    hasEbook: itemHasEbook(libraryItem) || itemHasEbook(localLibraryItem),
    manual: !!manual
  }
}

export const state = () => ({
  byItemId: {},
  loading: {},
  index: null, // { serverAddress, builtAt, groups: [{ key, title, author, items: [{ id, libraryId, title, hasAudio, hasEbook }] }] }
  indexById: {},
  indexing: false
})

export const getters = {
  getEditions: (state) => (itemId) => state.byItemId[itemId] || null,
  getIsLoading: (state) => (itemId) => !!state.loading[itemId],
  /** Library-wide index entry for an item: { hasAudio, hasEbook } of the other editions */
  getIndexEntry: (state) => (itemId) => state.indexById[itemId] || null,
  getIndexGroups: (state) => state.index?.groups || []
}

export const actions = {
  /**
   * Find other editions of a library item (ebook <-> audiobook) on the server and on the device
   * @returns {Promise<Array>} editions
   */
  async findForItem({ state, commit, rootState, rootGetters }, { libraryItem, force = false }) {
    if (!libraryItem || libraryItem.mediaType === 'podcast') return []
    const serverAddress = rootGetters['user/getServerAddress']
    const serverId = serverItemIdOf(libraryItem, serverAddress)
    const cacheKey = serverId || libraryItem.id
    if (!force && state.byItemId[cacheKey]) return state.byItemId[cacheKey]
    if (state.loading[cacheKey]) {
      // Wait for the running lookup
      for (let i = 0; i < 100 && state.loading[cacheKey]; i++) await new Promise((r) => setTimeout(r, 100))
      return state.byItemId[cacheKey] || []
    }
    commit('setLoading', { id: cacheKey, value: true })

    const editions = []
    const seen = new Set([libraryItem.id, serverId].filter(Boolean))
    const unlinks = new Set([...getManualUnlinks(cacheKey), ...getManualUnlinks(libraryItem.id)])
    const manualIds = new Set([...getManualLinks(cacheKey), ...getManualLinks(libraryItem.id)])

    try {
      // 1. Server search in every book library
      const canUseServer = !!rootState.user.serverConnectionConfig && rootState.networkConnected && rootState.socketConnected
      if (canUseServer) {
        const libraries = (rootState.libraries.libraries || []).filter((l) => l.mediaType === 'book')
        const title = getItemTitle(libraryItem)
        const query = (title.split(/\s*[:：]\s+|\s+[-–—]\s+/)[0] || title).trim()
        if (query) {
          const responses = await Promise.all(
            libraries.map((lib) =>
              this.$nativeHttp.get(`/api/libraries/${lib.id}/search?q=${encodeURIComponent(query)}&limit=12`, { connectTimeout: 6000 }).catch((error) => {
                console.warn('[editions] search failed', lib.id, error)
                return null
              })
            )
          )
          for (const res of responses) {
            for (const result of res?.book || []) {
              const candidate = result.libraryItem
              if (!candidate || seen.has(candidate.id) || unlinks.has(candidate.id)) continue
              if (!manualIds.has(candidate.id) && !isSameBook(libraryItem, candidate)) continue
              seen.add(candidate.id)
              const local = await this.$db.getLocalLibraryItemByLId(candidate.id).catch(() => null)
              editions.push(toEdition(candidate, local, manualIds.has(candidate.id)))
            }
          }
        }

        // 2. Manual links that the search did not find
        for (const id of manualIds) {
          if (seen.has(id) || id.startsWith('local_')) continue
          const item = await this.$nativeHttp.get(`/api/items/${id}?expanded=1`, { connectTimeout: 6000 }).catch(() => null)
          if (!item) continue
          seen.add(id)
          const local = await this.$db.getLocalLibraryItemByLId(id).catch(() => null)
          editions.push(toEdition(item, local, true))
        }
      }

      // 3. Downloaded items (works offline)
      const localItems = (await this.$db.getLocalLibraryItems('book').catch(() => [])) || []
      for (const local of localItems) {
        if (seen.has(local.id) || (local.libraryItemId && seen.has(local.libraryItemId))) continue
        if (unlinks.has(local.id) || (local.libraryItemId && unlinks.has(local.libraryItemId))) continue
        if (libraryItem.localLibraryItem?.id === local.id) continue
        const manual = manualIds.has(local.id) || (local.libraryItemId && manualIds.has(local.libraryItemId))
        if (!manual && !isSameBook(libraryItem, local)) continue
        seen.add(local.id)
        editions.push(toEdition(local, local, manual))
      }
    } catch (error) {
      console.error('[editions] findForItem failed', error)
    }

    // Audiobooks first when looking from an ebook and vice versa
    const selfHasAudio = itemHasAudio(libraryItem)
    editions.sort((a, b) => Number(selfHasAudio ? b.hasEbook : b.hasAudio) - Number(selfHasAudio ? a.hasEbook : a.hasAudio))

    commit('setEditions', { id: cacheKey, editions })
    commit('setLoading', { id: cacheKey, value: false })
    return editions
  },

  link({ state, commit, dispatch }, { itemA, itemB }) {
    linkEditions(itemA.id, itemB.id)
    commit('clearCache')
    if (state.index) commit('setIndex', state.index)
    return dispatch('findForItem', { libraryItem: itemA, force: true })
  },

  unlink({ state, commit, dispatch }, { itemA, itemB }) {
    unlinkEditions(itemA.id, itemB.id)
    commit('clearCache')
    if (state.index) commit('setIndex', state.index)
    return dispatch('findForItem', { libraryItem: itemA, force: true })
  },

  loadIndexFromStorage({ commit, rootGetters }) {
    try {
      const stored = JSON.parse(localStorage.getItem(INDEX_STORAGE_KEY) || 'null')
      if (stored && stored.serverAddress === rootGetters['user/getServerAddress']) {
        commit('setIndex', stored)
        return stored
      }
    } catch (error) {
      console.warn('[editions] invalid stored index', error)
    }
    return null
  },

  /**
   * Group every book on the server by title + author to find items that are
   * editions of each other. Used for card badges and the "Read & Listen" shelf.
   */
  async buildIndex({ state, commit, dispatch, rootState, rootGetters }, { force = false } = {}) {
    if (state.indexing) return state.index
    const serverAddress = rootGetters['user/getServerAddress']
    if (!serverAddress || !rootState.socketConnected) return state.index
    const existing = state.index || (await dispatch('loadIndexFromStorage'))
    if (!force && existing && existing.serverAddress === serverAddress && Date.now() - existing.builtAt < INDEX_MAX_AGE) return existing

    commit('setIndexing', true)
    try {
      const libraries = (rootState.libraries.libraries || []).filter((l) => l.mediaType === 'book')
      const groups = new Map()
      let count = 0
      for (const lib of libraries) {
        for (let page = 0; count < INDEX_MAX_ITEMS; page++) {
          const res = await this.$nativeHttp.get(`/api/libraries/${lib.id}/items?minified=1&limit=${INDEX_PAGE_SIZE}&page=${page}`, { connectTimeout: 15000 }).catch((error) => {
            console.warn('[editions] index page failed', lib.id, page, error)
            return null
          })
          const results = res?.results || []
          for (const item of results) {
            count++
            const title = getItemTitle(item)
            const authors = getAuthorNames(item)
            const key = editionGroupKey(title, authors)
            if (!key) continue
            if (!groups.has(key)) groups.set(key, { key, title, author: authors.join(', '), items: [] })
            groups.get(key).items.push({ id: item.id, libraryId: lib.id, title, hasAudio: itemHasAudio(item), hasEbook: itemHasEbook(item) })
          }
          if (results.length < INDEX_PAGE_SIZE) break
        }
      }

      const linked = []
      for (const group of groups.values()) {
        if (group.items.length < 2) continue
        // Only interesting when the group mixes formats across different items
        const audio = group.items.filter((i) => i.hasAudio)
        const ebook = group.items.filter((i) => i.hasEbook)
        if (!audio.length || !ebook.length) continue
        if (audio.length === 1 && ebook.length === 1 && audio[0].id === ebook[0].id) continue
        linked.push(group)
      }
      linked.sort((a, b) => normalizeMainTitle(a.title).localeCompare(normalizeMainTitle(b.title)))

      const index = { serverAddress, builtAt: Date.now(), groups: linked }
      try {
        localStorage.setItem(INDEX_STORAGE_KEY, JSON.stringify(index))
      } catch (error) {
        console.warn('[editions] Failed to store index', error)
      }
      commit('setIndex', index)
      return index
    } finally {
      commit('setIndexing', false)
    }
  }
}

export const mutations = {
  setEditions(state, { id, editions }) {
    state.byItemId = { ...state.byItemId, [id]: editions }
  },
  setLoading(state, { id, value }) {
    state.loading = { ...state.loading, [id]: value }
  },
  clearCache(state) {
    state.byItemId = {}
  },
  setIndexing(state, value) {
    state.indexing = value
  },
  setIndex(state, index) {
    state.index = index
    const byId = {}
    for (const group of index?.groups || []) {
      for (const item of group.items) {
        const unlinked = getManualUnlinks(item.id)
        const others = group.items.filter((i) => i.id !== item.id && !unlinked.includes(i.id))
        if (!others.length) continue
        byId[item.id] = {
          key: group.key,
          otherHasAudio: others.some((i) => i.hasAudio),
          otherHasEbook: others.some((i) => i.hasEbook),
          otherIds: others.map((i) => i.id)
        }
      }
    }
    state.indexById = byId
  }
}
