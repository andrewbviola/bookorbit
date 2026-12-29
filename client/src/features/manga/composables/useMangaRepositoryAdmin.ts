import { ref, shallowRef } from 'vue'
import type { CreateMangaRepository, MangaRepositoryAdmin, UpdateMangaExtensionSettings, UpdateMangaRepository } from '@bookorbit/types'
import { adminErrorText } from '../lib/errors'
import {
  createRepository,
  deleteRepository,
  fetchRepositoryAdmins,
  installExtension,
  refreshRepository,
  uninstallExtension,
  updateExtensionSettings,
  updateRepository,
} from './manga-api'

export type RepositoryResult = { ok: true; repository: MangaRepositoryAdmin } | { ok: false; message: string }

/** The connected repositories. Every change answers with the repository as it now is, sources included. */
export function useMangaRepositoryAdmin() {
  const repositories = shallowRef<MangaRepositoryAdmin[]>([])
  const loading = ref(true)
  const loadError = ref<string | null>(null)

  async function load(): Promise<void> {
    loading.value = true
    loadError.value = null
    try {
      repositories.value = await fetchRepositoryAdmins()
    } catch (reason) {
      loadError.value = adminErrorText(reason, 'mangaRepositories.errors.load')
    } finally {
      loading.value = false
    }
  }

  function keep(repository: MangaRepositoryAdmin): void {
    const known = repositories.value.some((entry) => entry.id === repository.id)
    repositories.value = known
      ? repositories.value.map((entry) => (entry.id === repository.id ? repository : entry))
      : [...repositories.value, repository]
  }

  async function change(send: () => Promise<MangaRepositoryAdmin>, fallbackKey: string): Promise<RepositoryResult> {
    try {
      const repository = await send()
      keep(repository)
      return { ok: true, repository }
    } catch (reason) {
      return { ok: false, message: adminErrorText(reason, fallbackKey) }
    }
  }

  function create(payload: CreateMangaRepository) {
    return change(() => createRepository(payload), 'mangaRepositories.errors.connect')
  }

  function update(id: number, payload: UpdateMangaRepository) {
    return change(() => updateRepository(id, payload), 'mangaRepositories.errors.save')
  }

  function refresh(id: number) {
    return change(() => refreshRepository(id), 'mangaRepositories.errors.refresh')
  }

  function install(id: number, pkgName: string) {
    return change(() => installExtension(id, pkgName), 'mangaRepositories.errors.install')
  }

  function uninstall(id: number, pkgName: string) {
    return change(() => uninstallExtension(id, pkgName), 'mangaRepositories.errors.uninstall')
  }

  function configureExtension(id: number, payload: UpdateMangaExtensionSettings) {
    return change(() => updateExtensionSettings(id, payload), 'mangaRepositories.errors.extensionSettings')
  }

  /** Null once it is gone, otherwise why it is not. */
  async function disconnect(id: number): Promise<string | null> {
    try {
      await deleteRepository(id)
      repositories.value = repositories.value.filter((entry) => entry.id !== id)
      return null
    } catch (reason) {
      return adminErrorText(reason, 'mangaRepositories.errors.disconnect')
    }
  }

  return { repositories, loading, loadError, load, create, update, refresh, install, uninstall, configureExtension, disconnect }
}
