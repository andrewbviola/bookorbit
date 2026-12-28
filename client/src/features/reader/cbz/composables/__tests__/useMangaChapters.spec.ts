import { effectScope, type EffectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MangaChapter } from '@bookorbit/types'
import { api } from '@/lib/api'
import { useMangaChapters } from '../useMangaChapters'

vi.mock('@/lib/api', () => ({ api: vi.fn<typeof api>() }))

const chapter = (id: number): MangaChapter => ({ id, ordinal: id - 1, name: `Chapter ${id}`, number: id, scanlator: null, pageCount: 20 })
const page = (ids: number[], total: number) => new Response(JSON.stringify({ items: ids.map(chapter), total }))

describe('useMangaChapters', () => {
  let scope: EffectScope

  beforeEach(() => {
    vi.resetAllMocks()
    scope = effectScope()
  })
  afterEach(() => scope.stop())

  const open = (ordinal = 0) => scope.run(() => useMangaChapters(11, () => ordinal))!
  const requested = () => vi.mocked(api).mock.calls.map(([path]) => path)

  it('starts on the page holding the open chapter, and returns there when a search is cleared', async () => {
    vi.mocked(api).mockImplementation(async () => page([121], 300))
    const list = open(120)
    await list.load()
    await list.search('  final  ')
    await list.search('')

    expect(requested()).toEqual([
      '/api/v1/manga/books/11/chapters?page=3&limit=50',
      '/api/v1/manga/books/11/chapters?page=1&limit=50&q=final',
      '/api/v1/manga/books/11/chapters?page=3&limit=50',
    ])
    expect(list.totalPages.value).toBe(6)
  })

  it('keeps the newest page when an older answer arrives last', async () => {
    const answers: Array<(response: Response) => void> = []
    vi.mocked(api).mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    const list = open()
    const first = list.load()
    const second = list.goToPage(2)
    answers[1]!(page([51], 100))
    await second
    answers[0]!(page([1], 100))
    await first

    expect(list.chapters.value.map(({ id }) => id)).toEqual([51])
    expect(list.loading.value).toBe(false)
  })

  it('falls back to the last page when the list has shrunk', async () => {
    vi.mocked(api)
      .mockResolvedValueOnce(page([], 60))
      .mockResolvedValueOnce(page([51], 60))
    const list = open(400)
    await list.load()

    expect(list.page.value).toBe(2)
    expect(list.chapters.value.map(({ id }) => id)).toEqual([51])
  })

  it('reports a failure and recovers on retry', async () => {
    vi.mocked(api)
      .mockResolvedValueOnce(new Response('', { status: 502 }))
      .mockResolvedValueOnce(page([1], 1))
    const list = open()
    await list.load()
    expect(list.failed.value).toBe(true)
    await list.load()
    expect(list.failed.value).toBe(false)
    expect(list.chapters.value).toHaveLength(1)
  })
})
