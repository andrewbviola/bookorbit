<script setup lang="ts">
import { computed, toRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import { Check, Download, Layers, Loader2, RefreshCw, Square, Trash2 } from '@lucide/vue'
import type { MangaBook } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import ChapterPickerPanel from '@/features/reader/cbz/components/ChapterPickerPanel.vue'
import { seriesLocation } from '@/features/series/lib/series-location'
import { useMangaBook } from '../composables/useMangaBook'

const props = defineProps<{ manga: MangaBook; title: string | null }>()
const emit = defineEmits<{ changed: [] }>()
const { t } = useI18n()
function changed() {
  emit('changed')
}
const {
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
} = useMangaBook(toRef(props, 'manga'), changed)

const isVolumeSplit = computed(() => props.manga.splitMode === 'volumes')
const volumeCount = computed(() => props.manga.volumeCount ?? 1)
const hasMultipleVolumes = computed(() => isVolumeSplit.value && volumeCount.value > 1)
const volumeSummary = computed(() => {
  if (!isVolumeSplit.value) return null
  return t('mangaBook.volumeProgress', {
    label: props.manga.volumeLabel ?? `Vol. ${props.manga.volumeIndex ?? 1}`,
    index: props.manga.volumeIndex ?? 1,
    total: volumeCount.value,
  })
})
const allDownloaded = computed(() => download.value?.state === 'completed')
const showDownloadBanner = computed(() => {
  const status = download.value
  if (!status) return false
  return status.state !== 'idle' || status.cachedChapters > 0 || status.cachedPages > 0
})
const downloadPercent = computed(() => {
  const status = download.value
  if (!status || status.totalChapters <= 0) return 0
  return Math.min(100, Math.round((status.cachedChapters / status.totalChapters) * 100))
})
const formattedBytes = computed(() => {
  const bytes = download.value?.cachedBytes ?? 0
  if (bytes <= 0) return null
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
})
const downloadSummary = computed(() => {
  const status = download.value
  if (!status) return ''
  if (status.state === 'completed') {
    return formattedBytes.value
      ? t('mangaBook.downloadCompleteSized', { count: status.totalChapters, size: formattedBytes.value })
      : t('mangaBook.downloadComplete', { count: status.totalChapters })
  }
  if (status.state === 'queued') {
    return t('mangaBook.downloadQueued', { cached: status.cachedChapters, total: status.totalChapters })
  }
  if (status.state === 'downloading') {
    if (status.currentChapterName) {
      return t('mangaBook.downloadingChapter', {
        cached: status.cachedChapters,
        total: status.totalChapters,
        chapter: status.currentChapterName,
      })
    }
    return t('mangaBook.downloadingProgress', { cached: status.cachedChapters, total: status.totalChapters })
  }
  return formattedBytes.value
    ? t('mangaBook.downloadPartialSized', { cached: status.cachedChapters, total: status.totalChapters, size: formattedBytes.value })
    : t('mangaBook.downloadPartial', { cached: status.cachedChapters, total: status.totalChapters })
})
const confirmTitle = computed(() =>
  removeScope.value === 'series' ? t('mangaBook.confirmSeries', { count: volumeCount.value }) : t('mangaBook.confirm', { title: props.title }),
)
const confirmDescription = computed(() => t(removeScope.value === 'series' ? 'mangaBook.confirmSeriesBody' : 'mangaBook.confirmBody'))
const confirmLabel = computed(() => t(removeScope.value === 'series' ? 'mangaBook.removeSeries' : 'mangaBook.remove'))
</script>

<template>
  <div class="mx-auto flex h-full min-h-80 max-w-4xl flex-col gap-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0 flex-1 basis-48">
        <p class="truncate text-base font-semibold text-foreground">{{ title }}</p>
        <p class="truncate text-sm text-muted-foreground">
          {{ manga.sourceName }} · {{ manga.repositoryName }}
          <template v-if="volumeSummary"> · {{ volumeSummary }}</template>
        </p>
      </div>
      <div v-if="allowed" class="flex flex-wrap items-center gap-2">
        <Button v-if="isVolumeSplit && manga.seriesId" variant="outline" size="sm" as-child>
          <RouterLink :to="seriesLocation(manga.seriesId, 'books')" data-testid="manga-chapters-open-series">
            <Layers aria-hidden="true" />
            <span>{{ t('mangaBook.openSeries') }}</span>
          </RouterLink>
        </Button>
        <Button v-if="downloading" variant="outline" size="sm" :disabled="busy" data-testid="manga-download-stop" @click="cancelDownload">
          <Square class="size-3.5" aria-hidden="true" />
          {{ t('mangaBook.downloadStop') }}
        </Button>
        <Button
          v-else-if="manga.available && !allDownloaded"
          variant="outline"
          size="sm"
          :disabled="busy"
          data-testid="manga-download-start"
          @click="startDownload"
        >
          <Download aria-hidden="true" />
          {{ t(download?.state === 'failed' ? 'mangaBook.downloadRetry' : 'mangaBook.downloadAll') }}
        </Button>
        <Button v-if="manga.available" variant="outline" size="sm" :disabled="busy" @click="checkForUpdates">
          <RefreshCw :class="{ 'animate-spin': pending === 'refresh' }" aria-hidden="true" />
          {{ t('mangaBook.check') }}
        </Button>
        <Button variant="ghost" size="sm" class="text-destructive" :disabled="busy" :aria-label="t('mangaBook.remove')" @click="askToRemove">
          <Trash2 aria-hidden="true" />
          <span class="max-sm:hidden">{{ t('mangaBook.remove') }}</span>
        </Button>
        <Button
          v-if="hasMultipleVolumes"
          variant="ghost"
          size="sm"
          class="text-destructive"
          :disabled="busy"
          data-testid="manga-remove-series"
          @click="askToRemoveSeries"
        >
          <Trash2 aria-hidden="true" />
          <span>{{ t('mangaBook.removeSeries') }}</span>
        </Button>
      </div>
    </div>
    <p v-if="!allowed" class="text-sm text-muted-foreground">{{ t('mangaCatalog.errors.restricted') }}</p>
    <template v-else>
      <p v-if="!manga.available" class="text-sm text-muted-foreground" role="status">{{ t('mangaBook.offline') }}</p>
      <div
        v-if="showDownloadBanner"
        class="flex flex-col gap-1.5 rounded-lg border border-border bg-card px-3.5 py-2.5 text-xs"
        data-testid="manga-download-status"
        role="status"
      >
        <div class="flex items-center justify-between gap-3">
          <span class="flex min-w-0 items-center gap-2 font-medium text-foreground">
            <Loader2 v-if="downloading" class="size-3.5 shrink-0 motion-safe:animate-spin text-primary" aria-hidden="true" />
            <Check v-else-if="allDownloaded" class="size-3.5 shrink-0 text-success" aria-hidden="true" />
            <span class="truncate">{{ downloadSummary }}</span>
          </span>
          <span v-if="!allDownloaded" class="shrink-0 tabular-nums text-muted-foreground">{{ downloadPercent }}%</span>
        </div>
        <div v-if="!allDownloaded" class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div class="h-full rounded-full bg-primary transition-[width] duration-300" :style="{ width: `${downloadPercent}%` }" />
        </div>
        <p v-if="download?.state === 'failed' && download.lastError" role="alert" class="break-words text-destructive">
          {{ download.lastError }}
        </p>
      </div>
      <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card">
        <ChapterPickerPanel :key="manga.chapterCount" :book-id="manga.bookId" :current-chapter="manga.currentChapter" @select="openChapter" />
      </div>
      <ConfirmDialog
        :open="confirming"
        :title="confirmTitle"
        :description="confirmDescription"
        :confirm-label="confirmLabel"
        :busy="pending === 'remove'"
        @confirm="remove"
        @cancel="cancelRemoval"
      />
    </template>
  </div>
</template>
