import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import type { AddMangaTitleOptions, MangaBook, MangaTitleDetail } from '@bookorbit/types'
import { useLibraries } from '@/features/library/composables/useLibraries'
import { readerErrorText } from '../lib/errors'
import { addMangaTitle, fetchMangaTitle, type MangaSourceRef } from './manga-api'

export interface MangaTitleRef extends MangaSourceRef {
  titleId: number
}

/** The open title's details, and adding it to the reader's own library. */
export function useMangaTitle(target: Ref<MangaTitleRef | null>, onBook: (titleId: number, bookId: number | null) => void) {
  const { refreshLibraries } = useLibraries()
  const detail = shallowRef<MangaTitleDetail | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)
  const adding = ref(false)
  const addError = ref<string | null>(null)
  let controller: AbortController | undefined

  async function load(): Promise<void> {
    controller?.abort()
    detail.value = null
    error.value = null
    addError.value = null
    adding.value = false
    const current = target.value
    loading.value = current !== null
    if (!current) return
    const own = new AbortController()
    controller = own
    try {
      const found = await fetchMangaTitle(current, current.titleId, own.signal)
      if (own.signal.aborted) return
      detail.value = found
      onBook(found.id, found.bookId)
    } catch (reason) {
      if (!own.signal.aborted) error.value = readerErrorText(reason, 'mangaCatalog.errors.title')
    } finally {
      if (!own.signal.aborted) loading.value = false
    }
  }

  /** The book is added even if the reader moves on meanwhile, so the libraries always refresh. */
  async function add(options?: AddMangaTitleOptions): Promise<MangaBook | null> {
    const current = target.value
    if (!current || !detail.value || adding.value) return null
    const own = controller
    adding.value = true
    addError.value = null
    try {
      const book = await addMangaTitle(current, current.titleId, options)
      onBook(current.titleId, book.bookId)
      if (!own?.signal.aborted && detail.value) detail.value = { ...detail.value, bookId: book.bookId, seriesId: book.seriesId ?? null }
      void refreshLibraries()
      return book
    } catch (reason) {
      if (!own?.signal.aborted) addError.value = readerErrorText(reason, 'mangaCatalog.errors.add')
      return null
    } finally {
      if (!own?.signal.aborted) adding.value = false
    }
  }

  watch(() => JSON.stringify(target.value), load, { immediate: true })
  onScopeDispose(() => controller?.abort())

  return { detail, loading, error, adding, addError, load, add }
}
