import { computed, ref } from 'vue'
import { flushPromises, shallowMount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CbxReaderSettings, MangaReaderChapter, ReadingProgressWrite } from '@bookorbit/types'

import CbzReaderView from './CbzReaderView.vue'
import CbzSettingsPanel from './components/CbzSettingsPanel.vue'
import ChapterEndCard from './components/ChapterEndCard.vue'
import ChapterPicker from './components/ChapterPicker.vue'

const mocks = vi.hoisted(() => ({
  api: vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(),
  routeQuery: {} as Record<string, string>,
  routerReplace: vi.fn<(to: { query: Record<string, string> }) => Promise<void>>().mockResolvedValue(undefined),
  scrollToIndex: vi.fn<(index: number) => void>(),
  toastError: vi.fn<(message: string) => void>(),
}))

vi.mock('@/lib/api', () => ({ api: mocks.api }))
vi.mock('vue-sonner', () => ({ toast: { error: mocks.toastError } }))
vi.mock('@/features/auth/composables/useAuth', () => ({ useAuth: () => ({ user: ref(null) }) }))
vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { bookId: '11', fileId: '22' }, query: mocks.routeQuery }),
  useRouter: () => ({ back: vi.fn<() => void>(), push: vi.fn<() => Promise<void>>(), replace: mocks.routerReplace }),
  onBeforeRouteLeave: vi.fn<() => void>(),
}))
vi.mock('@tanstack/vue-virtual', () => ({
  useVirtualizer: (options: { value: { count: number; getItemKey: (index: number) => string | number } }) =>
    computed(() => ({
      getVirtualItems: () =>
        Array.from({ length: options.value.count }, (_, index) => ({
          key: options.value.getItemKey(index),
          index,
          start: index * 1_000,
          end: (index + 1) * 1_000,
        })),
      getTotalSize: () => options.value.count * 1_000,
      measureElement: vi.fn<() => void>(),
      scrollToIndex: mocks.scrollToIndex,
    })),
}))

/** Three chapters of 4, 1 and 3 pages. */
const CHAPTER_PAGES = [4, 1, 3]
const FIRST_ID = 101

function chapter(id: number): MangaReaderChapter {
  const ordinal = id - FIRST_ID
  return {
    id,
    ordinal,
    name: `Chapter ${ordinal + 1}`,
    number: ordinal + 1,
    scanlator: null,
    pageCount: CHAPTER_PAGES[ordinal]!,
    chapterCount: CHAPTER_PAGES.length,
    previousChapterId: ordinal > 0 ? id - 1 : null,
    nextChapterId: ordinal < CHAPTER_PAGES.length - 1 ? id + 1 : null,
    startPage: CHAPTER_PAGES.slice(0, ordinal).reduce((sum, pages) => sum + pages, 0),
  }
}

const json = (body: unknown) => new Response(JSON.stringify(body))

const server = {
  progress: { percentage: 0, text: { cfi: null as string | null, page: null as number | null } },
  savedChapterId: FIRST_ID,
  isManga: true,
  /** Chapters whose request hangs until the test answers it. */
  held: new Map<number, (response: Response) => void>(),
  hold: new Set<number>(),
  failing: new Set<number>(),
}

async function answer(path: string, init?: RequestInit): Promise<Response> {
  const url = new URL(path, 'http://localhost')
  if (url.pathname === '/api/v1/reading-progress') {
    return json(init?.method === 'PUT' ? {} : { items: [{ fileId: 22, updatedAt: null, ...server.progress }] })
  }
  if (url.pathname === '/api/v1/cbz/files/22/pages') {
    if (!server.isManga) return json({ pageCount: 5 })
    const id = Number(url.searchParams.get('chapterId') ?? server.savedChapterId)
    if (server.failing.has(id)) return new Response('', { status: 502 })
    if (server.hold.has(id)) return new Promise((resolve) => server.held.set(id, resolve))
    return json({ pageCount: chapter(id).pageCount, manga: chapter(id) })
  }
  if (url.pathname === '/api/v1/books/11') return json({ title: 'Some manga' })
  return json({ items: [], total: 0 })
}

function savedPositions() {
  return mocks.api.mock.calls
    .filter(([path, init]) => path === '/api/v1/reading-progress' && init?.method === 'PUT')
    .map(([, init]) => {
      const [write] = (JSON.parse(String(init?.body)) as { writes: ReadingProgressWrite[] }).writes
      return { cfi: write!.text?.cfi, page: write!.text?.page, percentage: write!.percentage }
    })
}

describe('CbzReaderView with a manga', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    localStorage.clear()
    mocks.routeQuery = {}
    mocks.api.mockImplementation(answer)
    server.progress = { percentage: 0, text: { cfi: null, page: null } }
    server.savedChapterId = FIRST_ID
    server.isManga = true
    server.hold.clear()
    server.held.clear()
    server.failing.clear()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0)
      return 1
    })
  })

  afterEach(() => {
    wrapper.unmount()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  async function open(props: { peekMode?: boolean } = {}) {
    wrapper = shallowMount(CbzReaderView, { props: { bookId: 11, fileId: 22, ...props }, global: { renderStubDefaultSlot: true } })
    await flushPromises()
  }

  const shownPage = () => wrapper.get('[data-testid="cbz-paginated-pages"] img').attributes('src')
  const pageUrl = (id: number, page: number) => `/api/v1/cbz/files/22/pages/${page}?chapterId=${id}`

  /** Reads the page for a moment, then presses a key. */
  async function press(key: string, afterMs = 1_000) {
    vi.setSystemTime(Date.now() + afterMs)
    window.dispatchEvent(new KeyboardEvent('keydown', { key }))
    await flushPromises()
  }
  const turnForward = (afterMs?: number) => press('ArrowLeft', afterMs)
  const turnBack = (afterMs?: number) => press('ArrowRight', afterMs)
  const settleSave = async () => {
    await vi.advanceTimersByTimeAsync(2_000)
    await flushPromises()
  }

  function useViewSettings(settings: Partial<CbxReaderSettings>) {
    localStorage.setItem('reader:book:22', JSON.stringify(settings))
  }

  it('resumes on the exact saved page and saves nothing until the reader moves', async () => {
    server.savedChapterId = 103
    server.progress = { percentage: 80, text: { cfi: 'manga:103:2', page: 7 } }
    await open()
    await settleSave()

    expect(shownPage()).toBe(pageUrl(103, 1))
    expect(wrapper.text()).toContain('2 / 3 · Chapter 3')
    expect(savedPositions()).toEqual([])
    expect(wrapper.find('[data-testid="comic-notes-toggle"]').exists()).toBe(false)
  })

  it('opens a linked chapter at its own page rather than the saved one', async () => {
    server.savedChapterId = 103
    server.progress = { percentage: 80, text: { cfi: 'manga:103:3', page: 8 } }
    mocks.routeQuery = { format: 'cbz', chapterId: '101' }
    await open()
    expect(shownPage()).toBe(pageUrl(101, 0))
    wrapper.unmount()

    mocks.routeQuery = { format: 'cbz', chapterId: '101', page: '3' }
    await open()
    expect(shownPage()).toBe(pageUrl(101, 2))
  })

  it('reads right to left unless this book was set otherwise', async () => {
    localStorage.setItem('reader:default:cbx', JSON.stringify({ direction: 'ltr', bgColor: 'white' }))
    await open()
    expect(wrapper.getComponent(CbzSettingsPanel).props('settings')).toMatchObject({ direction: 'rtl', bgColor: 'white' })
    wrapper.unmount()

    useViewSettings({ direction: 'ltr' })
    await open()
    expect(wrapper.getComponent(CbzSettingsPanel).props('settings').direction).toBe('ltr')
    await wrapper.getComponent(CbzSettingsPanel).vm.$emit('reset')
    expect(wrapper.getComponent(CbzSettingsPanel).props('settings').direction).toBe('rtl')
  })

  it('turns from the end of one chapter to the start of the next, and back to its end', async () => {
    mocks.routeQuery = { chapterId: '101', page: '4', format: 'cbz' }
    await open()

    await turnForward(100)
    expect(shownPage()).toBe(pageUrl(101, 3))
    await turnForward()
    expect(shownPage()).toBe(pageUrl(102, 0))
    expect(wrapper.get('[data-testid="chapter-notice"]').text()).toBe('Chapter 2')
    expect(mocks.routerReplace.mock.lastCall?.[0].query).toEqual({ chapterId: '102', format: 'cbz' })

    // A one-page chapter is both the first and the last page, so a burst of turns must stop on it.
    await turnForward(100)
    expect(shownPage()).toBe(pageUrl(102, 0))
    await settleSave()
    expect(savedPositions()).toEqual([{ cfi: 'manga:102:1', page: 5, percentage: expect.closeTo(66.67, 1) }])

    await turnBack()
    expect(shownPage()).toBe(pageUrl(101, 3))
  })

  it('reaches 100 percent only past the last page of the last chapter', async () => {
    mocks.routeQuery = { chapterId: '103', page: '2' }
    await open()
    await turnForward()
    await settleSave()
    await turnForward()
    expect(wrapper.get('[data-testid="chapter-notice"]').text()).toBe('This is the last chapter for now')
    await settleSave()
    expect(savedPositions()).toEqual([
      { cfi: 'manga:103:3', page: 8, percentage: 100 },
      { cfi: 'manga:103:3', page: 8, percentage: 100 },
    ])
  })

  it('stays on the page, with its progress, when the next chapter cannot be opened', async () => {
    mocks.routeQuery = { chapterId: '101', page: '4' }
    server.failing.add(102)
    await open()
    await turnForward()
    expect(mocks.toastError).toHaveBeenCalledOnce()
    expect(shownPage()).toBe(pageUrl(101, 3))
    await settleSave()
    expect(savedPositions()).toEqual([])

    server.failing.clear()
    await turnForward()
    expect(shownPage()).toBe(pageUrl(102, 0))
  })

  it('drops a slow chapter once the reader pages on in this one', async () => {
    mocks.routeQuery = { chapterId: '101', page: '4' }
    server.hold.add(102)
    await open()
    await turnForward()
    expect(wrapper.get('[data-testid="chapter-notice"]').text()).toBe('Opening chapter…')
    await turnBack()
    server.held.get(102)!(json({ pageCount: 1, manga: chapter(102) }))
    await flushPromises()
    expect(shownPage()).toBe(pageUrl(101, 2))
    expect(wrapper.find('[data-testid="chapter-notice"]').exists()).toBe(false)
  })

  it('ignores images of the chapter just left', async () => {
    mocks.routeQuery = { chapterId: '102' }
    await open()
    const left = wrapper.get('[data-testid="cbz-paginated-pages"] img').element
    await turnForward()
    left.dispatchEvent(new Event('error'))
    left.dispatchEvent(new Event('load'))
    await flushPromises()
    expect(wrapper.text()).not.toContain('This page could not be loaded')
    expect(wrapper.get('[data-testid="cbz-paginated-pages"] img').classes()).toContain('opacity-0')
  })

  it('jumps to a picked chapter, and leaves the page alone when the open one is picked', async () => {
    mocks.routeQuery = { chapterId: '101', page: '3' }
    await open()
    const picker = wrapper.getComponent(ChapterPicker)
    picker.vm.$emit('update:open', true)
    await flushPromises()
    picker.vm.$emit('select', 101)
    await flushPromises()
    expect(picker.props('open')).toBe(false)
    expect(shownPage()).toBe(pageUrl(101, 2))

    picker.vm.$emit('select', 103)
    await flushPromises()
    expect(shownPage()).toBe(pageUrl(103, 0))
  })

  it('saves the chapter on screen when closed before the save is due', async () => {
    mocks.routeQuery = { chapterId: '101', page: '4' }
    await open()
    await turnForward()
    wrapper.unmount()
    await flushPromises()
    expect(savedPositions()).toEqual([expect.objectContaining({ cfi: 'manga:102:1' })])
  })

  it('never saves while peeking', async () => {
    mocks.routeQuery = { chapterId: '101', page: '4', mode: 'peek' }
    await open({ peekMode: true })
    await turnForward()
    await settleSave()
    expect(shownPage()).toBe(pageUrl(102, 0))
    expect(savedPositions()).toEqual([])
  })

  it('reads on past the end of a strip with a fresh pull, not with the scroll that reached it', async () => {
    useViewSettings({ scrollMode: 'long-strip' })
    mocks.routeQuery = { chapterId: '101', page: '3' }
    await open()
    expect(mocks.scrollToIndex).toHaveBeenLastCalledWith(2, { align: 'start' })
    expect(wrapper.getComponent(ChapterEndCard).props('chapter').id).toBe(101)

    const strip = wrapper.get('[data-page="0"]').element.parentElement!.parentElement!
    Object.defineProperties(strip, { scrollHeight: { value: 4_000 }, clientHeight: { value: 1_000 } })
    strip.scrollTop = 3_000
    strip.dispatchEvent(new Event('scroll'))
    const wheel = async (afterMs: number) => {
      vi.setSystemTime(Date.now() + afterMs)
      strip.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }))
      await flushPromises()
    }
    for (let coasted = 0; coasted < 1_000; coasted += 100) await wheel(100)
    expect(wrapper.getComponent(ChapterEndCard).props('chapter').id).toBe(101)

    await wheel(300)
    expect(wrapper.getComponent(ChapterEndCard).props('chapter').id).toBe(102)
    expect(mocks.scrollToIndex).toHaveBeenLastCalledWith(0, { align: 'start' })
  })

  it('leaves a comic on disk as it was', async () => {
    server.isManga = false
    server.progress = { percentage: 40, text: { cfi: null, page: 2 } }
    await open()
    expect(shownPage()).toBe('/api/v1/cbz/files/22/pages/1')
    expect(wrapper.findComponent(ChapterPicker).exists()).toBe(false)
    expect(wrapper.find('[data-testid="comic-notes-toggle"]').exists()).toBe(true)
    expect(wrapper.getComponent(CbzSettingsPanel).props('settings').direction).toBe('ltr')

    await press('ArrowRight')
    await settleSave()
    expect(savedPositions()).toEqual([{ cfi: null, page: 3, percentage: 60 }])
    expect(mocks.routerReplace).not.toHaveBeenCalled()
  })
})
