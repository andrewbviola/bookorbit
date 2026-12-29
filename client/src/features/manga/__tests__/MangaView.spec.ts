import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, ref, type Component } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { Permission, type MangaBrowsePage, type MangaRepositoryInfo } from '@bookorbit/types'
import { i18n } from '@/i18n'
import MangaView from '../views/MangaView.vue'
import { sourceKey } from '../lib/sources'
import { deferred, mangaDetail, mangaRepository, mangaSource, mangaTitle, response } from './fixtures'

const mocks = vi.hoisted(() => ({
  api: vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(),
  success: vi.fn<(message: string) => void>(),
}))
const user = ref<{ id: number; isSuperuser: boolean; permissions: string[] }>({ id: 7, isSuperuser: false, permissions: [] })
vi.mock('@/features/auth/composables/useAuth', () => ({ useAuth: () => ({ user }) }))
vi.mock('vue-sonner', () => ({ toast: { success: mocks.success } }))
vi.mock('@/lib/api', () => ({ api: mocks.api, NetworkError: class NetworkError extends Error {} }))

const DEX = '2499283573021220255'
const TITLES = `/api/v1/manga/repositories/1/sources/${DEX}/titles`
const HERE = `/manga?repository=1&source=${DEX}`
const witch = mangaTitle(55, 'Witch Hat')
const other = mangaTitle(56, 'Other Tale', { bookId: 90, hasCover: false })

let repositories: MangaRepositoryInfo[]
let answers: Record<string, () => Response | Promise<Response>>
const list = (page: Partial<MangaBrowsePage> = {}) => response(200, { items: [witch, other], hasNextPage: true, ...page })

const body = () => new DOMWrapper(document.body)
const sheet = () => body().find('[data-testid="manga-title-sheet"]')
const calls = (prefix: string) => mocks.api.mock.calls.map(([url]) => url).filter((url) => url.startsWith(prefix))
const button = (name: string) =>
  body()
    .findAll('button')
    .find((entry) => entry.text() === name)!

/** The app keeps this page alive while the reader looks at a book. */
const Kept = defineComponent({
  render: () =>
    h(RouterView, null, { default: ({ Component: page }: { Component: Component }) => h(KeepAlive, { include: ['MangaView'] }, () => h(page)) }),
})

async function open(path: string, root: Component = defineComponent({ render: () => h(RouterView) })) {
  const blank = { render: () => null }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: blank },
      { path: '/manga', name: 'manga', component: MangaView },
      { path: '/book/:bookId', name: 'book-detail', component: blank },
      { path: '/series/:seriesId', name: 'series-detail', component: blank },
      { path: '/settings/admin/manga', name: 'settings-admin-manga', component: blank },
      { path: '/settings/account/restrictions', name: 'settings-account-restrictions', component: blank },
    ],
  })
  await router.push('/')
  await router.push(path)
  const wrapper = mount(root, { attachTo: document.body, global: { plugins: [router] } })
  await flushPromises()
  return { wrapper, router, query: () => router.currentRoute.value.query }
}

enableAutoUnmount(afterEach)

describe('Manga page', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
    localStorage.clear()
    mocks.success.mockClear()
    user.value = { id: 7, isSuperuser: false, permissions: [Permission.MangaAccess] }
    repositories = [
      mangaRepository({ sources: [mangaSource(), mangaSource({ id: '12', name: 'Plain', lang: 'fr', supportsLatest: false, nsfw: true })] }),
    ]
    answers = {
      [`${TITLES}/55/add`]: () => response(201, { bookId: 321 }),
      [`${TITLES}/55`]: () => response(200, mangaDetail(witch)),
      [`${TITLES}/56`]: () => response(200, mangaDetail(other)),
      [`${TITLES}?`]: () => list(),
      '/api/v1/manga/repositories/1/sources/12/titles?': () => list({ items: [], hasNextPage: false }),
      '/api/v1/libraries': () => response(200, []),
    }
    mocks.api.mockReset().mockImplementation(async (url) => {
      if (url === '/api/v1/manga/repositories') return response(200, repositories)
      const key = Object.keys(answers).find((prefix) => url.startsWith(prefix))
      if (!key) throw new Error(`Unexpected request: ${url}`)
      return answers[key]!()
    })
  })

  describe('choosing a source', () => {
    it('asks for one when there are several, then lists it and remembers it for this reader', async () => {
      const { wrapper, query } = await open('/manga')
      expect(wrapper.get('[data-testid="manga-choose-source"]').text()).toContain('Choose a source')
      expect(calls(TITLES)).toEqual([])
      await wrapper.findAll('[data-testid="manga-source-option"]')[0]!.trigger('click')
      await flushPromises()
      expect(query()).toEqual({ repository: '1', source: DEX })
      expect(calls(TITLES)).toEqual([`${TITLES}?mode=popular&page=1`])
      expect(localStorage.getItem('bookorbit:manga-source:7')).toContain(DEX)
    })

    it('opens the only source at once', async () => {
      repositories = [mangaRepository()]
      const { query } = await open('/manga')
      expect(query().source).toBe(DEX)
    })

    it('opens the source used last, and never the one another account used', async () => {
      localStorage.setItem('bookorbit:manga-source:7', sourceKey(1, '12'))
      const mine = await open('/manga')
      expect(mine.query().source).toBe('12')
      mine.wrapper.unmount()
      user.value = { ...user.value, id: 8 }
      const theirs = await open('/manga')
      expect(theirs.query().source).toBeUndefined()
    })

    it('says so when the source in the address is gone', async () => {
      const { wrapper } = await open('/manga?repository=1&source=999')
      expect(wrapper.get('[data-testid="manga-choose-source"] [role="alert"]').text()).toContain('no longer available')
    })

    it('carries a search over to another source, and drops the page', async () => {
      const { wrapper, query } = await open(`${HERE}&q=witch&page=3`)
      await wrapper.get('[data-testid="manga-source-button"]').trigger('click')
      await flushPromises()
      const plain = body()
        .findAll('[data-testid="manga-source-option"]')
        .find((option) => option.text().includes('Plain'))!
      await plain.trigger('click')
      await flushPromises()
      expect(query()).toEqual({ repository: '1', source: '12', q: 'witch' })
      expect(wrapper.text()).toContain('No titles match “witch”')
    })
  })

  describe('without anything to browse', () => {
    it('explains a refusal for restricted accounts instead of offering a retry', async () => {
      mocks.api.mockResolvedValue(response(403, { message: 'Forbidden' }))
      const { wrapper } = await open('/manga')
      expect(wrapper.text()).toContain("Manga sources aren't available to you")
      expect(wrapper.text()).toContain('See your restrictions')
      expect(wrapper.text()).not.toContain('Retry')
    })

    it('offers another try when the sources fail to load', async () => {
      mocks.api.mockResolvedValueOnce(response(500))
      const { wrapper } = await open('/manga')
      expect(wrapper.text()).toContain('The manga sources could not be loaded.')
      await button('Retry').trigger('click')
      await flushPromises()
      expect(wrapper.find('[data-testid="manga-choose-source"]').exists()).toBe(true)
    })

    it('sends only an administrator to the setup', async () => {
      repositories = []
      const reader = await open('/manga')
      expect(reader.wrapper.text()).toContain('An administrator has to connect a manga repository')
      expect(reader.wrapper.find('a').exists()).toBe(false)
      reader.wrapper.unmount()
      user.value = { id: 7, isSuperuser: false, permissions: [Permission.MangaAccess, Permission.ManageAppSettings] }
      const admin = await open('/manga')
      expect(admin.wrapper.get('[data-testid="manga-manage"]').attributes('href')).toBe('/settings/admin/manga')
      expect(admin.wrapper.text()).toContain('Connect a repository')
    })
  })

  describe('listing titles', () => {
    it('shows covers through the server, and marks titles already in the library', async () => {
      const { wrapper } = await open(HERE)
      const cards = wrapper.findAll('[data-manga-title]')
      expect(cards.map((card) => card.attributes('data-manga-title'))).toEqual(['55', '56'])
      expect(cards[0]!.html()).toContain(`${TITLES}/55/cover`)
      expect(cards[1]!.html()).not.toContain('/cover')
      expect(cards.map((card) => card.find('[data-testid="manga-card-in-library"]').exists())).toEqual([false, true])
    })

    it('switches to Latest only where the source has it', async () => {
      const { query } = await open(HERE)
      await button('Latest').trigger('click')
      await flushPromises()
      expect(query().mode).toBe('latest')
      expect(calls(TITLES).at(-1)).toBe(`${TITLES}?mode=latest&page=1`)
    })

    it('falls back to Popular when the address asks a source for a list it lacks', async () => {
      const { wrapper } = await open('/manga?repository=1&source=12&mode=latest')
      expect(calls('/api/v1/manga/repositories/1/sources/12')).toEqual(['/api/v1/manga/repositories/1/sources/12/titles?mode=popular&page=1'])
      expect(wrapper.text()).not.toContain('Latest')
      expect(wrapper.text()).toContain('No titles here')
    })

    it('searches on submit, not on every key, and goes back to Popular when cleared', async () => {
      const { wrapper, query } = await open(`${HERE}&page=2`)
      const input = wrapper.get('[data-testid="manga-search"]')
      await input.setValue('  witch hat ')
      await flushPromises()
      expect(calls(TITLES)).toHaveLength(1)
      await wrapper.get('form[role="search"]').trigger('submit')
      await flushPromises()
      expect(query()).toEqual({ repository: '1', source: DEX, q: 'witch hat' })
      expect(calls(TITLES).at(-1)).toBe(`${TITLES}?mode=search&page=1&q=witch+hat`)
      await wrapper.get('[aria-label="Clear search"]').trigger('click')
      await flushPromises()
      expect(query()).toEqual({ repository: '1', source: DEX })
      expect(document.activeElement).toBe(input.element)
    })

    it('pages forward and back, and offers a way out past the end', async () => {
      const { wrapper, query } = await open(HERE)
      expect(button('Previous').attributes('disabled')).toBeDefined()
      answers[`${TITLES}?`] = () => list({ items: [], hasNextPage: false })
      await button('Next').trigger('click')
      await flushPromises()
      expect(query().page).toBe('2')
      expect(calls(TITLES).at(-1)).toBe(`${TITLES}?mode=popular&page=2`)
      expect(wrapper.text()).toContain('No more titles')
      expect(button('Next').attributes('disabled')).toBeDefined()
      await button('Back to the first page').trigger('click')
      await flushPromises()
      expect(query().page).toBeUndefined()
    })

    it('keeps the answer to the last request when an earlier one arrives late', async () => {
      const slow = deferred<Response>()
      answers[`${TITLES}?`] = () => slow.promise
      const { wrapper } = await open(HERE)
      expect(wrapper.findAll('[data-testid="manga-card-skeleton"]').length).toBeGreaterThan(0)
      answers[`${TITLES}?`] = () => list({ items: [mangaTitle(70, 'Newest')], hasNextPage: false })
      await button('Latest').trigger('click')
      await flushPromises()
      slow.resolve(list())
      await flushPromises()
      expect(wrapper.findAll('[data-manga-title]').map((card) => card.attributes('data-manga-title'))).toEqual(['70'])
    })

    it('explains a source that does not answer, and tries again on request', async () => {
      answers[`${TITLES}?`] = () => response(502, { message: 'Suwayomi: stack trace' })
      const { wrapper } = await open(HERE)
      expect(wrapper.text()).toContain('The source did not answer.')
      expect(wrapper.text()).not.toContain('stack trace')
      answers[`${TITLES}?`] = () => list()
      await button('Retry').trigger('click')
      await flushPromises()
      expect(wrapper.findAll('[data-manga-title]')).toHaveLength(2)
    })
  })

  describe('a title', () => {
    it('opens over the list, shows what the source says, and closes back to its card', async () => {
      const { wrapper, query } = await open(HERE)
      const card = wrapper.get('[data-manga-title="55"] button')
      await card.trigger('click')
      await flushPromises()
      expect(query().title).toBe('55')
      expect(sheet().text()).toContain('A witch learns to draw.')
      expect(sheet().text()).toContain('From Dex in Main')
      expect(sheet().get('[data-testid="manga-fact-chapters"]').text()).toContain('1,204')
      expect(sheet().get('[data-testid="manga-fact-status"]').text()).toContain('Ongoing')
      expect(sheet().text()).toContain('No chapters are downloaded now')

      await sheet().trigger('keydown', { key: 'Escape' })
      await vi.waitFor(() => expect(query().title).toBeUndefined())
      await vi.waitFor(() => expect(document.activeElement).toBe(card.element))
      expect(sheet().exists()).toBe(false)
      expect(calls(`${TITLES}?`)).toHaveLength(1)
    })

    it('opens from its address, and closing stays on the page', async () => {
      const { router, query } = await open(`${HERE}&title=55`)
      expect(sheet().text()).toContain('Witch Hat')
      await sheet().trigger('keydown', { key: 'Escape' })
      await vi.waitFor(() => expect(query().title).toBeUndefined())
      expect(router.currentRoute.value.name).toBe('manga')
    })

    it('adds once, refreshes the libraries, and leads to the book', async () => {
      const slow = deferred<Response>()
      answers[`${TITLES}/55/add`] = () => slow.promise
      const { wrapper, router } = await open(`${HERE}&title=55`)
      const add = sheet().get<HTMLButtonElement>('[data-testid="manga-add"]')
      add.element.focus()
      await add.trigger('click')
      await add.trigger('click')
      expect(add.text()).toContain('Adding to your library')
      expect(calls('/api/v1/libraries')).toEqual([])
      slow.resolve(response(201, { bookId: 321 }))
      await flushPromises()

      const adds = mocks.api.mock.calls.filter(([url]) => url.endsWith('/add'))
      expect(adds).toEqual([
        [
          `${TITLES}/55/add`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ splitMode: 'single', download: true }),
          },
        ],
      ])
      expect(calls('/api/v1/libraries')).toHaveLength(1)
      expect(mocks.success).toHaveBeenCalledWith('“Witch Hat” is in your library')
      expect(wrapper.find('[data-manga-title="55"] [data-testid="manga-card-in-library"]').exists()).toBe(true)
      expect(sheet().find('[data-testid="manga-add"]').exists()).toBe(false)
      const link = sheet().get('[data-testid="manga-open-book"]')
      expect(document.activeElement).toBe(link.element)
      expect(link.attributes('href')).toBe('/book/321')
      await link.trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.params.bookId).toBe('321')
      expect(sheet().exists()).toBe(false)
    })

    it('lets the reader split a manga into volumes with a custom chapter count and links to the series', async () => {
      answers[`${TITLES}/55/add`] = () => response(201, { bookId: 321, seriesId: 88, splitMode: 'volumes', volumeCount: 4 })
      await open(`${HERE}&title=55`)

      await sheet().get('[data-testid="manga-mode-volumes"]').trigger('click')
      const input = sheet().get<HTMLInputElement>('[data-testid="manga-chapters-per-volume"]')
      await input.setValue('15')
      await sheet().get('[data-testid="manga-add"]').trigger('click')
      await flushPromises()

      const adds = mocks.api.mock.calls.filter(([url]) => url.endsWith('/add'))
      expect(adds).toEqual([
        [
          `${TITLES}/55/add`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ splitMode: 'volumes', chaptersPerVolume: 15, download: true }),
          },
        ],
      ])
      expect(sheet().get('[data-testid="manga-open-series"]').attributes('href')).toBe('/series/88')
      expect(sheet().get('[data-testid="manga-open-book"]').attributes('href')).toBe('/book/321')
    })

    it('gets out of the way of the book it leads to, and is there again on the way back', async () => {
      const { router, wrapper } = await open(`${HERE}&title=56`, Kept)
      await sheet().get('[data-testid="manga-open-book"]').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('book-detail')
      expect(sheet().exists()).toBe(false)
      router.back()
      await vi.waitFor(() => expect(sheet().exists()).toBe(true))
      await flushPromises()
      expect(wrapper.findAll('[data-manga-title]')).toHaveLength(2)
      expect(calls(`${TITLES}?`)).toHaveLength(1)
    })

    it('keeps the button after a failed add, and says what happened', async () => {
      answers[`${TITLES}/55/add`] = () => response(429, { message: 'ThrottlerException' })
      await open(`${HERE}&title=55`)
      await sheet().get('[data-testid="manga-add"]').trigger('click')
      await flushPromises()
      expect(sheet().get('[role="alert"]').text()).toBe('Too many requests at once. Wait a moment and try again.')
      expect(sheet().get('[data-testid="manga-add"]').text()).toBe('Add to library')
      expect(calls('/api/v1/libraries')).toEqual([])
      expect(mocks.success).not.toHaveBeenCalled()
    })

    it('offers the book, not a second entry, for a title already added', async () => {
      await open(`${HERE}&title=56`)
      expect(sheet().find('[data-testid="manga-add"]').exists()).toBe(false)
      expect(sheet().get('[data-testid="manga-open-book"]').attributes('href')).toBe('/book/90')
    })

    it('offers another try when the details fail', async () => {
      answers[`${TITLES}/55`] = () => response(404)
      await open(`${HERE}&title=55`)
      expect(sheet().text()).toContain('This is no longer available from the source.')
      expect(sheet().find('[data-testid="manga-add"]').exists()).toBe(false)
      answers[`${TITLES}/55`] = () => response(200, mangaDetail(witch))
      await sheet()
        .findAll('button')
        .find((entry) => entry.text() === 'Retry')!
        .trigger('click')
      await flushPromises()
      expect(sheet().find('[data-testid="manga-add"]').exists()).toBe(true)
    })
  })
})
