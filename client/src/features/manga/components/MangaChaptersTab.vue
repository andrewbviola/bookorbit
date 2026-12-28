<script setup lang="ts">
import { computed, toRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import { Layers, RefreshCw, Trash2 } from '@lucide/vue'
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
const { allowed, busy, pending, confirming, removeScope, openChapter, checkForUpdates, askToRemove, askToRemoveSeries, cancelRemoval, remove } =
  useMangaBook(toRef(props, 'manga'), changed)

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
