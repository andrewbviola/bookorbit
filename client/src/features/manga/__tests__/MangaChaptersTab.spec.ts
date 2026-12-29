import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { Permission, type MangaBook } from '@bookorbit/types'
import { i18n } from '@/i18n'
import { hasChaptersTab } from '@/features/book/lib/book-detail-tabs'
import MangaChaptersTab from '../components/MangaChaptersTab.vue'
import { response } from './fixtures'

const mocks = vi.hoisted(() => ({
  api: vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(),
  success: vi.fn<(message: string) => void>(),
  error: vi.fn<(message: string) => void>(),
}))
const user = ref({ isSuperuser: false, permissions: [Permission.MangaAccess] })
vi.mock('@/features/auth/composables/useAuth', () => ({ useAuth: () => ({ user }) }))
vi.mock('vue-sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }))
vi.mock('@/lib/api', () => ({ api: mocks.api, NetworkError: class NetworkError extends Error {} }))

const manga: MangaBook = {
  bookId: 17,
  fileId: 91,
  libraryId: 4,
  repositoryId: 1,
  repositoryName: 'Main',
  sourceId: '9123456789012345678',
  sourceName: 'Moon',
  mangaId: 33,
  chapterCount: 75,
  currentChapter: { id: 130, ordinal: 51 },
  available: true,
  refreshedAt: '2026-01-01T00:00:00Z',
}

async function open(book = manga) {
  const blank = { render: () => null }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/book/:bookId', name: 'book-detail', component: blank },
      { path: '/series/:seriesId', name: 'series-detail', component: blank },
      { path: '/read/:bookId/:fileId', name: 'reader', component: blank },
      { path: '/manga', name: 'manga', component: blank },
    ],
  })
  await router.push('/book/17?tab=chapters')
  const wrapper = mount(MangaChaptersTab, { attachTo: document.body, props: { manga: book, title: 'The Door' }, global: { plugins: [router] } })
  await flushPromises()
  const button = (text: string) => wrapper.findAll('button').find((entry) => entry.text().includes(text))!
  return { wrapper, router, button }
}

enableAutoUnmount(afterEach)
describe('Manga book chapters', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
    user.value.permissions = [Permission.MangaAccess]
    mocks.success.mockClear()
    mocks.error.mockClear()
    mocks.api.mockReset().mockImplementation(async (url, init) => {
      if (url.endsWith('/chapters?page=2&limit=50'))
        return response(200, {
          items: [
            { id: 130, ordinal: 51, name: 'Part 52', scanlator: 'Moon Team', pageCount: 8 },
            { id: 131, ordinal: 52, name: 'Part 53', pageCount: null },
          ],
          total: 75,
        })
      if (url.endsWith('/17/refresh') && init?.method === 'POST') return response(200, { ...manga, chapterCount: 77 })
      if (url.endsWith('/17/download') && init?.method === 'POST')
        return response(200, {
          bookId: 17,
          state: 'downloading',
          cachedChapters: 10,
          totalChapters: 75,
          cachedPages: 200,
          cachedBytes: 5_000_000,
          currentChapterOrdinal: 10,
          currentChapterName: 'Part 11',
          lastError: null,
        })
      if (url.endsWith('/17/download') && init?.method === 'DELETE')
        return response(200, {
          bookId: 17,
          state: 'idle',
          cachedChapters: 10,
          totalChapters: 75,
          cachedPages: 200,
          cachedBytes: 5_000_000,
          currentChapterOrdinal: null,
          currentChapterName: null,
          lastError: null,
        })
      if ((url.endsWith('/17') || url.endsWith('/17?scope=series')) && init?.method === 'DELETE') return response(204)
      if (url.endsWith('/libraries')) return response(200, [])
      throw new Error(`Unexpected request ${url}`)
    })
  })

  it('opens at the saved chapter without fetching any page images and routes directly to the selected chapter', async () => {
    expect(hasChaptersTab({ files: [], manga })).toBe(true)
    const { wrapper, router, button } = await open()
    expect(mocks.api.mock.calls.map(([url]) => url)).toEqual(['/api/v1/manga/books/17/chapters?page=2&limit=50'])
    expect(wrapper.get('[aria-current="true"]').text()).toContain('Part 52')
    await button('Part 53').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/read/17/91?format=cbz&chapterId=131')
  })

  it('checks updates in place and tells the parent to refresh the book', async () => {
    const { wrapper, button } = await open()
    await button('Check for new chapters').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('changed')).toHaveLength(1)
    expect(mocks.success).toHaveBeenCalledWith('Added 2 new chapters')
  })

  it('keeps cached chapters available offline and confirms removal of this copy only', async () => {
    const { wrapper, router, button } = await open({ ...manga, available: false, repositoryId: null })
    expect(wrapper.text()).toContain('disconnected')
    expect(button('Check for new chapters')).toBeUndefined()
    await button('Remove from library').trigger('click')
    await flushPromises()
    const dialog = new DOMWrapper(document.body).get('[role="dialog"]')
    expect(dialog.text()).toContain('reading progress')
    expect(mocks.api.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)
    await dialog
      .findAll('button')
      .find((entry) => entry.text() === 'Remove from library')!
      .trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('manga')
    expect(mocks.api.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(1)
  })

  it('offers no remote or destructive controls after manga access is revoked', async () => {
    user.value.permissions = []
    const { wrapper } = await open()
    expect(wrapper.find('button').exists()).toBe(false)
    expect(mocks.api).not.toHaveBeenCalled()
  })

  it('shows volume context, links to the series, and removes the entire series when confirmed', async () => {
    const volumeBook: MangaBook = {
      ...manga,
      splitMode: 'volumes',
      chaptersPerVolume: 10,
      volumeIndex: 1,
      volumeCount: 4,
      volumeLabel: 'Vol. 1',
      seriesId: 88,
    }
    const { wrapper, router } = await open(volumeBook)

    expect(wrapper.text()).toContain('Vol. 1 (1 of 4)')
    expect(wrapper.get('[data-testid="manga-chapters-open-series"]').attributes('href')).toBe('/series/88')
    await wrapper.get('[data-testid="manga-remove-series"]').trigger('click')
    await flushPromises()
    const dialog = new DOMWrapper(document.body).get('[role="dialog"]')
    expect(dialog.text()).toContain('all 4 volumes')
    await dialog
      .findAll('button')
      .find((entry) => entry.text() === 'Remove entire series')!
      .trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('manga')
    expect(mocks.api.mock.calls.filter(([url, init]) => url.endsWith('/17?scope=series') && init?.method === 'DELETE')).toHaveLength(1)
  })

  it('starts and stops background chapter downloads and shows cached progress', async () => {
    const { wrapper } = await open()
    await wrapper.get('[data-testid="manga-download-start"]').trigger('click')
    await flushPromises()
    expect(mocks.success).toHaveBeenCalledWith('Downloading chapters to the server in the background.')
    expect(wrapper.get('[data-testid="manga-download-status"]').text()).toContain('Downloading Part 11 (10 of 75 chapters saved)')
    await wrapper.get('[data-testid="manga-download-stop"]').trigger('click')
    await flushPromises()
    expect(mocks.success).toHaveBeenCalledWith('Chapter download stopped. Already saved pages stay on the server.')
    expect(wrapper.get('[data-testid="manga-download-status"]').text()).toContain('10 of 75 chapters saved on server')
  })
})
