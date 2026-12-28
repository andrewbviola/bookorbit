import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { watchDebounced } from '@vueuse/core'
import type { MangaExtension } from '@bookorbit/types'
import { adminErrorText } from '../lib/errors'
import { fetchExtensions } from './manga-api'

const PAGE_SIZE = 50
const SEARCH_DELAY_MS = 300

/** The extensions one repository offers. They run to more than a thousand, so the server pages them. */
export function useMangaExtensions(repositoryId: Ref<number | null>) {
  const items = shallowRef<MangaExtension[]>([])
  const total = ref(0)
  const page = ref(1)
  const search = ref('')
  const loading = ref(false)
  const error = ref<string | null>(null)
  const totalPages = computed(() => Math.max(1, Math.ceil(total.value / PAGE_SIZE)))
  let searched = ''
  let controller: AbortController | undefined

  async function load(): Promise<void> {
    controller?.abort()
    error.value = null
    const id = repositoryId.value
    loading.value = id !== null
    if (id === null) return
    const own = new AbortController()
    controller = own
    try {
      const result = await fetchExtensions(id, { page: page.value, limit: PAGE_SIZE, search: searched }, own.signal)
      if (own.signal.aborted) return
      items.value = result.items
      total.value = result.total
    } catch (reason) {
      if (own.signal.aborted) return
      items.value = []
      total.value = 0
      error.value = adminErrorText(reason, 'mangaRepositories.errors.extensions')
    } finally {
      if (!own.signal.aborted) loading.value = false
    }
  }

  function goToPage(next: number): void {
    page.value = next
    void load()
  }

  function start(): void {
    items.value = []
    total.value = 0
    page.value = 1
    search.value = ''
    searched = ''
    void load()
  }

  watch(repositoryId, start, { immediate: true })
  watchDebounced(
    search,
    (value) => {
      const next = value.trim()
      if (next === searched) return
      searched = next
      goToPage(1)
    },
    { debounce: SEARCH_DELAY_MS },
  )
  onScopeDispose(() => controller?.abort())

  return { items, total, page, totalPages, search, loading, error, load, goToPage }
}
