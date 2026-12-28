import { computed, ref, shallowRef } from 'vue'
import type { MangaRepositoryInfo } from '@bookorbit/types'
import { mangaErrorKind, readerErrorText, type MangaErrorKind } from '../lib/errors'
import { sourceOptions } from '../lib/sources'
import { fetchMangaRepositories } from './manga-api'

/** The repositories a reader may browse, and every source in them. */
export function useMangaSources() {
  const repositories = shallowRef<MangaRepositoryInfo[]>([])
  const loaded = ref(false)
  const loading = ref(false)
  const error = shallowRef<{ kind: MangaErrorKind; message: string } | null>(null)
  const options = computed(() => sourceOptions(repositories.value))

  /** A failed refresh keeps the sources already on screen, except when access itself is gone. */
  async function load(): Promise<void> {
    if (loading.value) return
    loading.value = true
    try {
      repositories.value = await fetchMangaRepositories()
      error.value = null
      loaded.value = true
    } catch (reason) {
      const kind = mangaErrorKind(reason)
      if (kind === 'restricted') {
        repositories.value = []
        loaded.value = false
      }
      if (!loaded.value) error.value = { kind, message: readerErrorText(reason, 'mangaCatalog.errors.sources') }
    } finally {
      loading.value = false
    }
  }

  return { options, loaded, loading, error, load }
}
