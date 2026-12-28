import { computed, ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { Permission, type MangaBook } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { useLibraries } from '@/features/library/composables/useLibraries'
import { readerErrorText } from '../lib/errors'
import { refreshMangaBook, removeMangaBook } from './manga-api'

export function useMangaBook(manga: Readonly<Ref<MangaBook>>, changed: () => void) {
  const { t } = useI18n()
  const router = useRouter()
  const { refreshLibraries } = useLibraries()
  const { hasPermission, isDemoRestrictedAccount } = usePermissions()
  const allowed = computed(() => hasPermission(Permission.MangaAccess) && !isDemoRestrictedAccount.value)
  const pending = ref<'refresh' | 'remove' | null>(null)
  const removeScope = ref<'book' | 'series' | null>(null)
  const confirming = computed(() => removeScope.value !== null)
  const busy = computed(() => pending.value !== null)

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
  return { allowed, busy, pending, confirming, removeScope, openChapter, checkForUpdates, askToRemove, askToRemoveSeries, cancelRemoval, remove }
}
