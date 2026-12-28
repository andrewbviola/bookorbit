import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import type { MangaTitle } from '@bookorbit/types'
import { readerErrorText } from '../lib/errors'
import { fetchMangaTitles, type MangaListRequest } from './manga-api'

/** One page of a source's titles at a time. Every page asks a site, so only the latest request lives. */
export function useMangaCatalog(request: Ref<MangaListRequest | null>) {
  const items = shallowRef<MangaTitle[]>([])
  const hasNextPage = ref(false)
  const loading = ref(false)
  const error = ref<string | null>(null)
  let controller: AbortController | undefined

  async function load(): Promise<void> {
    controller?.abort()
    items.value = []
    hasNextPage.value = false
    error.value = null
    const current = request.value
    loading.value = current !== null
    if (!current) return
    const own = new AbortController()
    controller = own
    try {
      const page = await fetchMangaTitles(current, own.signal)
      if (own.signal.aborted) return
      // Sources reorder between requests and can list a title twice on one page.
      items.value = [...new Map(page.items.map((item) => [item.id, item])).values()]
      hasNextPage.value = page.hasNextPage
    } catch (reason) {
      if (!own.signal.aborted) error.value = readerErrorText(reason, 'mangaCatalog.errors.titles')
    } finally {
      if (!own.signal.aborted) loading.value = false
    }
  }

  /** Keeps a card's library mark in step with what its details, or adding it, just said. */
  function setBook(titleId: number, bookId: number | null): void {
    if (!items.value.some((item) => item.id === titleId && item.bookId !== bookId)) return
    items.value = items.value.map((item) => (item.id === titleId ? { ...item, bookId } : item))
  }

  watch(() => JSON.stringify(request.value), load, { immediate: true })
  onScopeDispose(() => controller?.abort())

  return { items, hasNextPage, loading, error, load, setBook }
}
