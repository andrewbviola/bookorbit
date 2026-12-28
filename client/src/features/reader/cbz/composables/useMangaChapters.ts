import { computed, onScopeDispose, ref } from 'vue'
import type { MangaChapter, MangaChapterPage } from '@bookorbit/types'
import { api } from '@/lib/api'

export const MANGA_CHAPTERS_PER_PAGE = 50

/** The chapters of a manga a page at a time, starting on the page that holds the open chapter. */
export function useMangaChapters(bookId: number, currentOrdinal: () => number) {
  const chapters = ref<MangaChapter[]>([])
  const total = ref(0)
  const page = ref(pageOfCurrentChapter())
  const query = ref('')
  const loading = ref(false)
  const failed = ref(false)
  const totalPages = computed(() => Math.max(1, Math.ceil(total.value / MANGA_CHAPTERS_PER_PAGE)))

  let controller: AbortController | null = null
  onScopeDispose(() => {
    controller?.abort()
    controller = null
  })

  function pageOfCurrentChapter(): number {
    return Math.floor(Math.max(0, currentOrdinal()) / MANGA_CHAPTERS_PER_PAGE) + 1
  }

  async function load(): Promise<void> {
    controller?.abort()
    const request = new AbortController()
    controller = request
    loading.value = true
    failed.value = false
    try {
      const params = new URLSearchParams({ page: String(page.value), limit: String(MANGA_CHAPTERS_PER_PAGE) })
      if (query.value) params.set('q', query.value)
      const res = await api(`/api/v1/manga/books/${bookId}/chapters?${params}`, { signal: request.signal })
      if (!res.ok) throw new Error('Chapter request failed')
      const data = (await res.json()) as MangaChapterPage
      if (controller !== request) return
      chapters.value = data.items
      total.value = data.total
      // A refresh can leave fewer chapters than the page asked for.
      if (page.value > totalPages.value) return await goToPage(totalPages.value)
    } catch {
      if (controller === request) failed.value = true
    } finally {
      if (controller === request) loading.value = false
    }
  }

  function goToPage(next: number): Promise<void> {
    page.value = next
    return load()
  }

  function search(text: string): Promise<void> {
    query.value = text.trim()
    return goToPage(query.value ? 1 : pageOfCurrentChapter())
  }

  return { chapters, total, page, totalPages, query, loading, failed, load, goToPage, search }
}
