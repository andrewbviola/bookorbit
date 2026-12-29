import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { Permission, type MangaExtension, type MangaRepositoryAdmin } from '@bookorbit/types'
import { i18n } from '@/i18n'
import MangaRepositorySettings from '../views/MangaRepositorySettings.vue'
import { deferred, mangaExtension, mangaRepositoryAdmin, mangaSource, response } from './fixtures'

const mocks = vi.hoisted(() => ({
  api: vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(),
  success: vi.fn<(message: string) => void>(),
  error: vi.fn<(message: string) => void>(),
}))
const user = ref<{ id: number; isSuperuser: boolean; permissions: string[] }>({ id: 1, isSuperuser: false, permissions: [] })
vi.mock('@/features/auth/composables/useAuth', () => ({ useAuth: () => ({ user }) }))
vi.mock('vue-sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }))
vi.mock('@/lib/api', () => ({ api: mocks.api, NetworkError: class NetworkError extends Error {} }))

/** The real menu opens on a pointer gesture jsdom does not raise. */
const stubs = {
  DropdownMenu: { template: '<div><slot /></div>' },
  DropdownMenuTrigger: { template: '<div><slot /></div>' },
  DropdownMenuContent: { template: '<div><slot /></div>' },
  DropdownMenuItem: { emits: ['click'], template: '<button @click="$emit(\'click\')"><slot /></button>' },
}

const ADMIN = '/api/v1/manga/admin/repositories'
let repositories: MangaRepositoryAdmin[]
let extensions: { items: MangaExtension[]; total: number }
let answer: (method: string, url: string, body: Record<string, unknown> | undefined) => Response | Promise<Response> | undefined

const body = () => new DOMWrapper(document.body)
const dialog = () => body().find('[role="dialog"]')
type Scope = Pick<DOMWrapper<Element>, 'findAll'>
const button = (name: string, within: Scope = body()) => {
  const found = within.findAll('button').find((entry) => (entry.attributes('aria-label') ?? entry.text()) === name)
  if (!found) throw new Error(`No button named "${name}"`)
  return found
}
const sent = (method: string) =>
  mocks.api.mock.calls
    .filter(([, init]) => (init?.method ?? 'GET') === method)
    .map(([url, init]) => [url, init?.body ? JSON.parse(String(init.body)) : undefined])

async function press(name: string, within?: Scope) {
  await button(name, within).trigger('click')
  await flushPromises()
}

async function open() {
  const blank = { render: () => null }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: blank },
      { path: '/settings/admin/users', name: 'settings-admin-users', component: blank },
    ],
  })
  const wrapper = mount(MangaRepositorySettings, { attachTo: document.body, global: { plugins: [router], stubs } })
  await flushPromises()
  return wrapper
}

async function fill(fields: Record<string, string>) {
  for (const [id, value] of Object.entries(fields)) await body().get(`#manga-repository-${id}`).setValue(value)
}

enableAutoUnmount(afterEach)

describe('Manga repository settings', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
    for (const mock of [mocks.success, mocks.error]) mock.mockClear()
    user.value = { id: 1, isSuperuser: false, permissions: [Permission.ManageAppSettings] }
    repositories = [mangaRepositoryAdmin()]
    extensions = { items: [mangaExtension('Dex', { installed: true }), mangaExtension('Night', { nsfw: true, lang: 'fr' })], total: 2 }
    answer = () => undefined
    mocks.api.mockReset().mockImplementation(async (url, init) => {
      const method = init?.method ?? 'GET'
      const custom = await answer(method, url, init?.body ? JSON.parse(String(init.body)) : undefined)
      if (custom) return custom
      if (method === 'GET' && url === ADMIN) return response(200, repositories)
      if (method === 'GET' && url.includes('/extensions?')) return response(200, extensions)
      throw new Error(`Unexpected request: ${method} ${url}`)
    })
  })

  it('shows and asks for nothing without the permission', async () => {
    user.value = { id: 1, isSuperuser: false, permissions: [Permission.MangaAccess] }
    const wrapper = await open()
    expect(wrapper.text()).toBe('')
    expect(mocks.api).not.toHaveBeenCalled()
  })

  it('offers another try when the list fails to load', async () => {
    mocks.api.mockResolvedValueOnce(response(500))
    const wrapper = await open()
    expect(wrapper.text()).toContain('The manga repositories could not be loaded.')
    await press('Retry')
    expect(wrapper.findAll('[data-testid="manga-repository"]')).toHaveLength(1)
  })

  it('says who can browse, with a way to the users only for someone who manages them', async () => {
    const wrapper = await open()
    expect(wrapper.text()).toContain('Browse and add manga')
    expect(wrapper.find('[data-testid="manga-manage-users"]').exists()).toBe(false)
    wrapper.unmount()
    user.value = { ...user.value, permissions: [Permission.ManageAppSettings, Permission.ManageUsers] }
    expect((await open()).find('[data-testid="manga-manage-users"]').exists()).toBe(true)
  })

  describe('connecting', () => {
    beforeEach(() => {
      repositories = []
    })

    it('explains the setup, then connects and leads on to the extensions', async () => {
      const created = mangaRepositoryAdmin({ name: 'Keiyoushi', sources: [] })
      answer = (method, url) => (method === 'POST' && url === ADMIN ? response(201, created) : undefined)
      const wrapper = await open()
      expect(wrapper.text()).toContain('Run Suwayomi')
      await wrapper.get('[data-testid="manga-connect"]').trigger('click')
      await flushPromises()
      await fill({ name: ' Keiyoushi ', server: 'http://suwayomi:4567', index: 'https://example.org/index.min.json', authorization: 'Basic abc' })
      await body().get('#manga-repository-private').trigger('click')
      await press('Save')

      expect(sent('POST')).toEqual([
        [
          ADMIN,
          {
            name: 'Keiyoushi',
            baseUrl: 'http://suwayomi:4567',
            indexUrl: 'https://example.org/index.min.json',
            authorization: 'Basic abc',
            allowPrivateAddress: true,
            enabled: true,
          },
        ],
      ])
      expect(mocks.success).toHaveBeenCalledWith('Keiyoushi connected')
      expect(wrapper.get('[data-testid="manga-repository-state"]').text()).toBe('No sources yet')
      expect(dialog().text()).toContain('Extensions of Keiyoushi')
    })

    it('points at the first field to fix and sends nothing', async () => {
      await open()
      await press('Connect a repository')
      expect(dialog().text()).not.toContain('Enter a name.')
      await fill({ name: 'Main', server: 'suwayomi:4567', index: 'http://example.org/index.json' })
      await press('Save')
      expect(document.activeElement?.id).toBe('manga-repository-server')
      expect(body().get('#manga-repository-server').attributes('aria-invalid')).toBe('true')
      expect(dialog().text()).toContain('Enter a full address that starts with http:// or https://.')
      expect(dialog().text()).toContain('The index URL has to start with https://.')
      expect(sent('POST')).toEqual([])
    })

    it('warns about a local address before the server refuses it', async () => {
      await open()
      await press('Connect a repository')
      await fill({ server: 'https://manga.example.org' })
      expect(dialog().find('[data-testid="manga-private-hint"]').exists()).toBe(false)
      await fill({ server: 'http://localhost:4567' })
      expect(dialog().find('[data-testid="manga-private-hint"]').exists()).toBe(true)
      expect(dialog().find('[data-testid="manga-localhost-hint"]').exists()).toBe(true)
      await body().get('#manga-repository-private').trigger('click')
      expect(dialog().find('[data-testid="manga-private-hint"]').exists()).toBe(false)
    })

    it('keeps what was typed when the server refuses, and says why', async () => {
      answer = (method) =>
        method === 'POST' ? response(400, { message: 'Set BOOK_REQUEST_ENCRYPTION_KEY before saving a Suwayomi authorization header' }) : undefined
      await open()
      await press('Connect a repository')
      await fill({ name: 'Main', server: 'https://manga.example.org', index: 'https://example.org/index.min.json', authorization: 'Basic abc' })
      await press('Save')
      expect(dialog().get('[role="alert"]').text()).toContain('Set BOOK_REQUEST_ENCRYPTION_KEY')
      expect(body().get<HTMLInputElement>('#manga-repository-name').element.value).toBe('Main')
      expect(mocks.success).not.toHaveBeenCalled()
    })
  })

  describe('a connected repository', () => {
    it('sends only what changed, and leaves the addresses fixed', async () => {
      repositories = [mangaRepositoryAdmin({ hasAuthorization: true })]
      answer = (method, _url, change) => (method === 'PATCH' ? response(200, { ...repositories[0], ...change, hasAuthorization: false }) : undefined)
      const wrapper = await open()
      expect(wrapper.text()).toContain('Authorization header saved')
      await press('Edit Main')
      expect(body().get('#manga-repository-server').attributes('readonly')).toBeDefined()
      await fill({ name: 'Renamed' })
      await dialog().get('[data-testid="manga-remove-header"]').trigger('click')
      expect(dialog().text()).toContain('The saved header is removed when you save.')
      await press('Save')
      expect(sent('PATCH')).toEqual([[`${ADMIN}/1`, { name: 'Renamed', authorization: '' }]])
      expect(wrapper.text()).toContain('Renamed')
      expect(wrapper.text()).not.toContain('Authorization header saved')
      expect(dialog().exists()).toBe(false)
    })

    it('lets admins hide a repository from non-admins and route it to a separate hidden library', async () => {
      answer = (method, _url, change) => (method === 'PATCH' ? response(200, { ...repositories[0], ...change }) : undefined)
      const wrapper = await open()
      await press('Edit Main')
      expect(body().get('#manga-repository-hide-recents').attributes('disabled')).toBeDefined()
      await body().get('#manga-repository-admin-only').trigger('click')
      await body().get('#manga-repository-library-name').setValue('18+ Manga')
      expect(body().get('#manga-repository-hide-recents').attributes('disabled')).toBeUndefined()
      await body().get('#manga-repository-hide-recents').trigger('click')
      await press('Save')
      expect(sent('PATCH')).toEqual([[`${ADMIN}/1`, { adminOnly: true, libraryName: '18+ Manga', hideFromRecents: true }]])
      expect(wrapper.text()).toContain('Admins only')
      expect(wrapper.text()).toContain('Library: 18+ Manga')
      expect(wrapper.text()).toContain('Hidden from recents')
    })

    it('closes without a request when nothing changed', async () => {
      await open()
      await press('Edit Main')
      await press('Save')
      expect(sent('PATCH')).toEqual([])
      expect(dialog().exists()).toBe(false)
    })

    it('hides it from readers, and leaves the switch as it was when that fails', async () => {
      answer = (method) => (method === 'PATCH' ? response(200, mangaRepositoryAdmin({ enabled: false })) : undefined)
      const wrapper = await open()
      const state = () => wrapper.get('[data-testid="manga-repository-state"]').text()
      expect(state()).toBe('On')
      await press('Let readers browse Main')
      expect(sent('PATCH')).toEqual([[`${ADMIN}/1`, { enabled: false }]])
      expect(state()).toBe('Off')
      answer = (method) => (method === 'PATCH' ? response(502, { message: 'Could not reach Suwayomi' }) : undefined)
      await press('Let readers browse Main')
      expect(mocks.error).toHaveBeenCalledWith('The changes could not be saved. Could not reach Suwayomi')
      expect(state()).toBe('Off')
    })

    it('refreshes its sources once at a time and lists them on request', async () => {
      const slow = deferred<Response>()
      answer = (method, url) => (method === 'POST' && url === `${ADMIN}/1/refresh` ? slow.promise : undefined)
      const wrapper = await open()
      await press('Refresh sources of Main')
      expect(button('Refresh sources of Main').attributes('disabled')).toBeDefined()
      slow.resolve(response(200, mangaRepositoryAdmin({ sources: [mangaSource(), mangaSource({ id: '2', name: 'Late', nsfw: true })] })))
      await flushPromises()
      expect(button('Refresh sources of Main').attributes('disabled')).toBeUndefined()
      expect(mocks.success).toHaveBeenCalledWith('Main has 2 sources')
      expect(wrapper.text()).not.toContain('Late')
      await press('2 sources')
      expect(wrapper.text()).toContain('Late')
    })

    it('asks before disconnecting, says what stays, and keeps it when that fails', async () => {
      answer = (method) => (method === 'DELETE' ? response(500) : undefined)
      const wrapper = await open()
      await press('Edit Main')
      await press('Disconnect')
      expect(sent('DELETE')).toEqual([])
      expect(dialog().get('[role="alert"]').text()).toContain('Nothing changes on Suwayomi.')
      await press('Disconnect')
      expect(dialog().text()).toContain('The repository could not be disconnected.')
      expect(wrapper.findAll('[data-testid="manga-repository"]')).toHaveLength(1)
      answer = (method) => (method === 'DELETE' ? response(204) : undefined)
      await press('Disconnect')
      await press('Disconnect')
      expect(sent('DELETE').at(-1)).toEqual([`${ADMIN}/1`, undefined])
      expect(wrapper.text()).toContain('No manga repository is connected')
    })
  })

  describe('extensions', () => {
    const row = (name: string) =>
      dialog()
        .findAll('[data-testid="manga-extension"]')
        .find((entry) => entry.text().includes(name))!

    it('installs only after the warning about whose code runs is answered', async () => {
      answer = (method, url) => {
        if (method !== 'POST' || url !== `${ADMIN}/1/install`) return undefined
        extensions = { ...extensions, items: extensions.items.map((item) => ({ ...item, installed: true })) }
        return response(201, mangaRepositoryAdmin({ sources: [mangaSource(), mangaSource({ id: '2', name: 'Night' })] }))
      }
      const wrapper = await open()
      await press('Extensions of Main')
      expect(row('Dex').text()).toContain('Installed')
      expect(row('Dex').find('button[aria-label="Remove Dex"]').exists()).toBe(true)
      expect(row('Night').text()).toContain('Adult content')

      await press('Install Night')
      const confirm = () => dialog().find('[data-testid="manga-install-confirm"]')
      expect(confirm().text()).toContain('Its code runs on your Suwayomi server')
      expect(confirm().element.contains(document.activeElement)).toBe(true)
      await press('Cancel', confirm())
      expect(sent('POST')).toEqual([])
      expect(document.activeElement).toBe(button('Install Night').element)

      await press('Install Night')
      await press('Install', confirm())
      expect(sent('POST')).toEqual([[`${ADMIN}/1/install`, { pkgName: 'org.example.night' }]])
      expect(mocks.success).toHaveBeenCalledWith('Night installed')
      expect(row('Night').text()).toContain('Installed')
      expect(wrapper.text()).toContain('2 sources')
    })

    it('removes an installed extension after confirmation and updates the repository sources', async () => {
      answer = (method, url) => {
        if (method !== 'POST' || url !== `${ADMIN}/1/uninstall`) return undefined
        extensions = {
          ...extensions,
          items: extensions.items.map((item) => (item.pkgName === 'org.example.dex' ? { ...item, installed: false } : item)),
        }
        return response(200, mangaRepositoryAdmin({ sources: [] }))
      }
      const wrapper = await open()
      await press('Extensions of Main')

      await press('Remove Dex')
      const confirm = () => dialog().find('[data-testid="manga-install-confirm"]')
      expect(confirm().text()).toContain('Remove Dex?')
      expect(confirm().text()).toContain('Existing entries and already saved pages stay')
      await press('Cancel', confirm())
      expect(sent('POST')).toEqual([])
      expect(document.activeElement).toBe(button('Remove Dex').element)

      await press('Remove Dex')
      await press('Remove', confirm())
      expect(sent('POST')).toEqual([[`${ADMIN}/1/uninstall`, { pkgName: 'org.example.dex' }]])
      expect(mocks.success).toHaveBeenCalledWith('Dex removed')
      expect(row('Dex').text()).not.toContain('Installed')
      expect(wrapper.text()).toContain('No sources yet')
    })

    it('says why a remove failed and lets it be tried again', async () => {
      answer = (method) => (method === 'POST' ? response(503, { message: 'Suwayomi has not removed this extension yet.' }) : undefined)
      await open()
      await press('Extensions of Main')
      await press('Remove Dex')
      await press('Remove', dialog().get('[data-testid="manga-install-confirm"]'))
      expect(dialog().get('[role="alert"]').text()).toBe('The extension could not be removed. Suwayomi has not removed this extension yet.')
      expect(button('Remove Dex').attributes('disabled')).toBeUndefined()
    })

    it('configures per-extension visibility and separate library placement', async () => {
      answer = (method, url, body) => {
        if (method !== 'PATCH' || url !== `${ADMIN}/1/extensions`) return undefined
        const settings = { adminOnly: body.adminOnly, libraryName: body.libraryName, hideFromRecents: body.hideFromRecents }
        extensions = {
          ...extensions,
          items: extensions.items.map((item) => (item.pkgName === 'org.example.dex' ? { ...item, settings } : item)),
        }
        return response(200, mangaRepositoryAdmin({ extensionSettings: { 'org.example.dex': settings } }))
      }
      await open()
      await press('Extensions of Main')
      await press('Configure Dex')
      const panel = dialog().get('[data-testid="manga-extension-settings"]')
      expect(panel.get('#manga-extension-hide-recents').attributes('disabled')).toBeDefined()
      await panel.get('#manga-extension-admin-only').trigger('click')
      await panel.get('#manga-extension-library-name').setValue('18+ Manga')
      expect(panel.get('#manga-extension-hide-recents').attributes('disabled')).toBeUndefined()
      await panel.get('#manga-extension-hide-recents').trigger('click')
      await panel.get('[data-testid="manga-extension-settings-save"]').trigger('click')
      await flushPromises()
      expect(sent('PATCH')).toEqual([
        [`${ADMIN}/1/extensions`, { pkgName: 'org.example.dex', adminOnly: true, libraryName: '18+ Manga', hideFromRecents: true }],
      ])
      expect(mocks.success).toHaveBeenCalledWith('Dex settings saved')
      expect(row('Dex').text()).toContain('Admins only')
      expect(row('Dex').text()).toContain('Library: 18+ Manga')
      expect(row('Dex').text()).toContain('Hidden from recents')
    })

    it('says why an install failed and lets it be tried again', async () => {
      answer = (method) => (method === 'POST' ? response(503, { message: 'Suwayomi has not installed this extension yet.' }) : undefined)
      await open()
      await press('Extensions of Main')
      await press('Install Night')
      await press('Install', dialog().get('[data-testid="manga-install-confirm"]'))
      expect(dialog().get('[role="alert"]').text()).toBe('The extension could not be installed. Suwayomi has not installed this extension yet.')
      expect(button('Install Night').attributes('disabled')).toBeUndefined()
    })

    it('asks the server for each page and search instead of loading them all', async () => {
      extensions = { ...extensions, total: 120 }
      await open()
      await press('Extensions of Main')
      expect(dialog().text()).toContain('120 extensions')
      const pages = () => sent('GET').flatMap(([url]) => (String(url).includes('/extensions?') ? [String(url).split('?')[1]] : []))
      expect(pages()).toEqual(['page=1&limit=50'])
      await dialog().get('nav [aria-label*="ext"]').trigger('click')
      await flushPromises()
      expect(pages().at(-1)).toBe('page=2&limit=50')

      extensions = { items: [], total: 0 }
      await dialog().get('[data-testid="manga-extension-search"]').setValue('ni')
      await dialog().get('[data-testid="manga-extension-search"]').setValue('nix')
      await vi.waitFor(() => expect(pages().at(-1)).toBe('page=1&limit=50&q=nix'))
      await flushPromises()
      expect(pages()).toHaveLength(3)
      expect(dialog().text()).toContain('No extensions match “nix”.')
    })
  })
})
