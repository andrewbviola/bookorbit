import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { Permission, type MangaBook, type MangaDownloadStatus } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { useLibraries } from '@/features/library/composables/useLibraries'
import { readerErrorText } from '../lib/errors'
import { cancelMangaDownload, fetchMangaDownload, refreshMangaBook, removeMangaBook, startMangaDownload } from './manga-api'

const POLL_INTERVAL_MS = 3_000

export function useMangaBook(manga: Readonly<Ref<MangaBook>>, changed: () => void) {
  const { t } = useI18n()
  const router = useRouter()
  const { refreshLibraries } = useLibraries()
  const { hasPermission, isDemoRestrictedAccount } = usePermissions()
  const allowed = computed(() => hasPermission(Permission.MangaAccess) && !isDemoRestrictedAccount.value)
  const pending = ref<'refresh' | 'remove' | 'download' | null>(null)
  const removeScope = ref<'book' | 'series' | null>(null)
  const confirming = computed(() => removeScope.value !== null)
  const busy = computed(() => pending.value !== null)
  const download = ref<MangaDownloadStatus | null>(manga.value.download ?? null)
  const downloading = computed(() => download.value?.state === 'queued' || download.value?.state === 'downloading')
  let pollTimer: ReturnType<typeof setTimeout> | null = null

  function clearPoll() {
    if (pollTimer !== null) {
      clearTimeout(pollTimer)
      pollTimer = null
    }
  }

  function schedulePoll() {
    clearPoll()
    if (!allowed.value || !downloading.value) return
    const { bookId } = manga.value
    pollTimer = setTimeout(() => {
      void pollDownload(bookId)
    }, POLL_INTERVAL_MS)
  }

  async function pollDownload(bookId: number) {
    pollTimer = null
    if (!allowed.value || manga.value.bookId !== bookId) return
    try {
      const previous = download.value?.state
      const next = await fetchMangaDownload(bookId)
      if (manga.value.bookId !== bookId) return
      download.value = next
      if (previous !== 'completed' && next.state === 'completed') {
        changed()
      }
      if (next.state === 'queued' || next.state === 'downloading') {
        schedulePoll()
      }
    } catch {
      if (downloading.value && manga.value.bookId === bookId) schedulePoll()
    }
  }

  watch(
    () => [manga.value.bookId, manga.value.download] as const,
    ([, nextDownload]) => {
      download.value = nextDownload ?? null
      schedulePoll()
    },
    { immediate: true },
  )

  onScopeDispose(clearPoll)

  function openChapter(chapterId: number) {
    if (!allowed.value || busy.value) return
    const { bookId, fileId } = manga.value
    void router.push({ name: 'reader', params: { bookId, fileId }, query: { format: 'cbz', chapterId: String(chapterId) } })
  }

  async function checkForUpdates() {
    if (!allowed.value || !manga.value.available || busy.value) return
    const { bookId, chapterCount } = manga.value
    pending.value = 'refresh'
    try {
      const updated = await refreshMangaBook(bookId)
      if (manga.value.bookId !== bookId) return
      if (updated.download) {
        download.value = updated.download
        schedulePoll()
      }
      const count = updated.addedChapters ?? updated.chapterCount - chapterCount
      const volumes = updated.addedVolumes ?? 0
      if (volumes > 0) {
        toast.success(t('mangaBook.addedWithVolumes', { chapters: count, volumes }))
      } else {
        toast.success(count > 0 ? t('mangaBook.added', { count }) : t('mangaBook.upToDate'))
      }
      changed()
    } catch (error) {
      toast.error(readerErrorText(error, 'mangaBook.refreshFailed'))
    } finally {
      pending.value = null
    }
  }

  async function startDownload() {
    if (!allowed.value || !manga.value.available || busy.value) return
    const { bookId } = manga.value
    pending.value = 'download'
    try {
      const status = await startMangaDownload(bookId)
      if (manga.value.bookId !== bookId) return
      download.value = status
      schedulePoll()
      toast.success(t('mangaBook.downloadStarted'))
    } catch (error) {
      toast.error(readerErrorText(error, 'mangaBook.downloadFailed'))
    } finally {
      pending.value = null
    }
  }

  async function cancelDownload() {
    if (!allowed.value || busy.value) return
    const { bookId } = manga.value
    pending.value = 'download'
    try {
      clearPoll()
      const status = await cancelMangaDownload(bookId)
      if (manga.value.bookId !== bookId) return
      download.value = status
      toast.success(t('mangaBook.downloadStopped'))
    } catch (error) {
      toast.error(readerErrorText(error, 'mangaBook.downloadCancelFailed'))
    } finally {
      pending.value = null
    }
  }

  function askToRemove() {
    if (allowed.value && !busy.value) removeScope.value = 'book'
  }
  function askToRemoveSeries() {
    if (allowed.value && !busy.value) removeScope.value = 'series'
  }
  function cancelRemoval() {
    removeScope.value = null
  }
  async function remove() {
    const scope = removeScope.value
    if (!allowed.value || !scope || busy.value) return
    const { bookId } = manga.value
    pending.value = 'remove'
    try {
      clearPoll()
      await removeMangaBook(bookId, scope === 'series' ? 'series' : undefined)
      removeScope.value = null
      toast.success(t(scope === 'series' ? 'mangaBook.removedSeries' : 'mangaBook.removed'))
      void refreshLibraries()
      if (Number(router.currentRoute.value.params.bookId) === bookId) await router.replace({ name: 'manga' })
    } catch (error) {
      toast.error(readerErrorText(error, 'mangaBook.removeFailed'))
    } finally {
      pending.value = null
    }
  }
  return {
    allowed,
    busy,
    pending,
    download,
    downloading,
    confirming,
    removeScope,
    openChapter,
    checkForUpdates,
    startDownload,
    cancelDownload,
    askToRemove,
    askToRemoveSeries,
    cancelRemoval,
    remove,
  }
}
