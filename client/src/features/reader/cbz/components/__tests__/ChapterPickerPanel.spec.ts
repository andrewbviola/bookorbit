import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MangaReaderChapter } from '@bookorbit/types'
import PaginationNav from '@/components/PaginationNav.vue'
import { api } from '@/lib/api'
import ChapterPickerPanel from '../ChapterPickerPanel.vue'

vi.mock('@/lib/api', () => ({ api: vi.fn<typeof api>() }))

const CURRENT: MangaReaderChapter = {
  id: 52,
  ordinal: 51,
  name: 'Chapter 52',
  number: 52,
  scanlator: null,
  pageCount: 18,
  chapterCount: 120,
  previousChapterId: 51,
  nextChapterId: 53,
  startPage: null,
}

function answerFrom(path: string): Response {
  const params = new URL(path, 'http://localhost').searchParams
  if (params.get('q') === 'nothing') return new Response(JSON.stringify({ items: [], total: 0 }))
  const first = (Number(params.get('page')) - 1) * 50
  const items = [first, first + 1].map((ordinal) => ({
    id: ordinal + 1,
    ordinal,
    name: `Chapter ${ordinal + 1}`,
    number: ordinal + 1,
    scanlator: 'Group',
    pageCount: ordinal % 2 ? 18 : null,
  }))
  return new Response(JSON.stringify({ items, total: 120 }))
}

describe('ChapterPickerPanel', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(api).mockReset()
    vi.mocked(api).mockImplementation(async (path) => answerFrom(String(path)))
  })
  afterEach(() => vi.useRealTimers())

  async function mountPanel() {
    const wrapper = mount(ChapterPickerPanel, { props: { bookId: 11, currentChapter: CURRENT } })
    await flushPromises()
    return wrapper
  }

  it('opens on the chapter being read and picks another', async () => {
    const wrapper = await mountPanel()
    const current = wrapper.get('[aria-current="true"]')
    expect(current.text()).toContain('Chapter 52')
    expect(current.text()).toContain('Group · 18 pages')

    await wrapper.findAll('li button')[0]!.trigger('click')
    expect(wrapper.emitted('select')).toEqual([[51]])
  })

  it('asks the server for each page of a long series', async () => {
    const wrapper = await mountPanel()
    const pager = wrapper.getComponent(PaginationNav)
    expect(pager.props()).toMatchObject({ page: 2, totalPages: 3 })
    pager.vm.$emit('update:page', 3)
    await flushPromises()
    expect(vi.mocked(api).mock.lastCall?.[0]).toBe('/api/v1/manga/books/11/chapters?page=3&limit=50')
    expect(wrapper.text()).toContain('Chapter 101')
  })

  it('searches once typing settles and says when nothing matches', async () => {
    const wrapper = await mountPanel()
    vi.mocked(api).mockClear()
    await wrapper.get('input').setValue('noth')
    await wrapper.get('input').setValue('nothing')
    expect(api).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(250)
    await flushPromises()
    expect(vi.mocked(api).mock.calls.map(([path]) => path)).toEqual(['/api/v1/manga/books/11/chapters?page=1&limit=50&q=nothing'])
    expect(wrapper.text()).toContain('No chapters match your search')
  })

  it('offers a retry when the chapters cannot be loaded', async () => {
    vi.mocked(api).mockResolvedValueOnce(new Response('', { status: 502 }))
    const wrapper = await mountPanel()
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.findAll('li')).toHaveLength(2)
  })
})
