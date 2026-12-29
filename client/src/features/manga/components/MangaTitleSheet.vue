<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import { BookImage, BookOpen, Check, Layers, Library, Loader2, Lock } from '@lucide/vue'
import type { AddMangaTitleOptions, MangaSplitMode, MangaTitle, MangaTitleDetail } from '@bookorbit/types'
import LoadErrorPanel from '@/components/LoadErrorPanel.vue'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { seriesLocation } from '@/features/series/lib/series-location'
import { formatNumber } from '@/i18n/formatters'
import { mangaLanguageLabel, type MangaSourceOption } from '../lib/sources'
import { mangaCreators, mangaStatusKey } from '../lib/title'
import MangaAdultBadge from './MangaAdultBadge.vue'

const props = defineProps<{
  open: boolean
  source: MangaSourceOption
  /** What the list already knew, shown while the source is asked for the rest. */
  preview: MangaTitle | null
  detail: MangaTitleDetail | null
  coverUrl: string | null
  loading: boolean
  error: string | null
  adding: boolean
  addError: string | null
}>()
const emit = defineEmits<{ close: []; add: [options: AddMangaTitleOptions]; retry: []; closed: [event: Event] }>()
const { t } = useI18n()

const actions = useTemplateRef<HTMLElement>('actions')
const title = computed(() => props.detail ?? props.preview)
const creators = computed(() => (title.value ? mangaCreators(title.value) : ''))
const statusKey = computed(() => (title.value ? mangaStatusKey(title.value.status) : null))
const description = computed(() => title.value?.description?.trim() ?? '')
const bookId = computed(() => title.value?.bookId ?? null)
const seriesId = computed(() => title.value?.seriesId ?? null)
const splitMode = ref<MangaSplitMode>('single')
const chaptersPerVolume = ref(10)
const downloadToServer = ref(true)
const clampedChaptersPerVolume = computed(() => Math.min(200, Math.max(1, Math.trunc(Number(chaptersPerVolume.value) || 10))))
const facts = computed(() => [
  ...(props.detail ? [{ key: 'chapters', label: t('mangaCatalog.detail.chapters'), value: formatNumber(props.detail.chapterCount) }] : []),
  ...(statusKey.value ? [{ key: 'status', label: t('mangaCatalog.detail.status'), value: t(statusKey.value) }] : []),
  { key: 'language', label: t('mangaCatalog.detail.language'), value: mangaLanguageLabel(props.source.source.lang) },
])

/** The server serves a cover for a while after listing it, and asking for the details allows it again. */
const failedCover = ref<string | null>(null)
const shownCover = computed(() => (props.coverUrl === failedCover.value ? null : props.coverUrl))
watch(
  () => props.detail,
  () => {
    failedCover.value = null
  },
)
watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      splitMode.value = 'single'
      chaptersPerVolume.value = 10
      downloadToServer.value = true
    }
  },
)
function handleCoverError() {
  failedCover.value = props.coverUrl
}
function selectSingleMode() {
  splitMode.value = 'single'
}
function selectVolumesMode() {
  splitMode.value = 'volumes'
}
function handleChaptersPerVolumeInput(event: Event) {
  const parsed = Number((event.target as HTMLInputElement).value)
  if (Number.isFinite(parsed)) chaptersPerVolume.value = parsed
}
function handleDownloadChange(event: Event) {
  downloadToServer.value = (event.target as HTMLInputElement).checked
}

/** Adding swaps the button for a link, and the keyboard should land on it rather than on nothing. */
watch(bookId, async (id, before) => {
  if (id === null || before !== null || !actions.value?.contains(document.activeElement)) return
  await nextTick()
  actions.value?.querySelector<HTMLElement>('a')?.focus()
})

function handleOpen(open: boolean) {
  if (!open) emit('close')
}
/** Kept focusable while it works: a disabled button would drop the keyboard to the page behind. */
function add() {
  if (props.adding) return
  const options: AddMangaTitleOptions =
    splitMode.value === 'volumes'
      ? { splitMode: 'volumes', chaptersPerVolume: clampedChaptersPerVolume.value, download: downloadToServer.value }
      : { splitMode: 'single', download: downloadToServer.value }
  emit('add', options)
}
function retry() {
  emit('retry')
}
function handleClosed(event: Event) {
  emit('closed', event)
}
</script>

<template>
  <Sheet :open="open" @update:open="handleOpen">
    <SheetContent class="w-full gap-0 overflow-y-auto sm:max-w-[480px]" data-testid="manga-title-sheet" @close-auto-focus="handleClosed">
      <div class="relative">
        <div v-if="shownCover" aria-hidden="true" class="pointer-events-none absolute inset-x-0 top-0 h-[330px] overflow-hidden">
          <img :src="shownCover" alt="" class="absolute -start-[20%] -top-[30%] h-[160%] w-[140%] max-w-none object-cover opacity-55 blur-[48px]" />
          <div class="absolute inset-0 bg-linear-to-b from-background/10 via-background/60 via-55% to-background" />
        </div>

        <div class="relative flex flex-col gap-5 px-5 pt-14 pb-7 text-sm text-foreground sm:px-6">
          <SheetHeader class="items-center gap-3.5 p-0 text-center">
            <img
              v-if="shownCover"
              :src="shownCover"
              alt=""
              class="aspect-[2/3] w-29 rounded-md border border-border bg-muted object-cover shadow-lg sm:w-33"
              @error="handleCoverError"
            />
            <span
              v-else
              class="grid aspect-[2/3] w-29 place-items-center rounded-md border border-border bg-muted text-muted-foreground sm:w-33"
              aria-hidden="true"
            >
              <BookImage class="size-8" />
            </span>
            <div class="flex max-w-full flex-col items-center gap-1">
              <SheetTitle class="text-[22px] leading-tight font-semibold break-words">{{
                title?.title ?? t(error ? 'mangaCatalog.title' : 'mangaCatalog.detail.loading')
              }}</SheetTitle>
              <p v-if="creators" class="text-muted-foreground">{{ creators }}</p>
              <p class="flex flex-wrap items-center justify-center gap-1.5 text-xs text-muted-foreground">
                {{ t('mangaCatalog.detail.source', { source: source.source.name, repository: source.repositoryName }) }}
                <MangaAdultBadge v-if="source.source.nsfw" :label="t('mangaCatalog.sources.adultLabel')" />
              </p>
              <SheetDescription class="sr-only">{{ t('mangaCatalog.detail.description') }}</SheetDescription>
            </div>
          </SheetHeader>

          <LoadErrorPanel v-if="error" :message="error" @retry="retry" />
          <template v-else>
            <dl class="flex divide-x divide-border rounded-xl border border-border bg-card/80 rtl:divide-x-reverse">
              <div v-if="loading" aria-hidden="true" class="flex min-w-0 flex-1 flex-col items-center gap-1.5 px-2 py-2.5">
                <Skeleton class="h-5 w-10" />
                <Skeleton class="h-3 w-14" />
              </div>
              <div
                v-for="fact in facts"
                :key="fact.key"
                class="flex min-w-0 flex-1 flex-col-reverse items-center justify-end gap-0.5 px-2 py-2.5 text-center"
                :data-testid="`manga-fact-${fact.key}`"
              >
                <dt class="text-xs text-muted-foreground">{{ fact.label }}</dt>
                <dd class="max-w-full font-semibold break-words">{{ fact.value }}</dd>
              </div>
            </dl>

            <div ref="actions" class="flex flex-col gap-2.5">
              <template v-if="bookId !== null">
                <Button v-if="seriesId !== null" as-child class="h-11 w-full text-[15px]">
                  <RouterLink :to="seriesLocation(seriesId, 'books')" data-testid="manga-open-series">
                    <Layers aria-hidden="true" />{{ t('mangaCatalog.detail.openSeries') }}
                  </RouterLink>
                </Button>
                <Button as-child :variant="seriesId !== null ? 'outline' : 'default'" class="h-11 w-full text-[15px]">
                  <RouterLink :to="{ name: 'book-detail', params: { bookId } }" data-testid="manga-open-book">
                    <BookOpen aria-hidden="true" />{{ t(seriesId !== null ? 'mangaCatalog.detail.openFirstVolume' : 'mangaCatalog.detail.open') }}
                  </RouterLink>
                </Button>
                <p class="flex items-start gap-2 text-xs text-muted-foreground">
                  <Check class="mt-px size-3.5 shrink-0 text-success" aria-hidden="true" />{{ t('mangaCatalog.detail.inLibraryNote') }}
                </p>
              </template>
              <Skeleton v-else-if="!detail" class="h-11 w-full" />
              <template v-else>
                <fieldset v-if="detail.chapterCount > 0" class="flex flex-col gap-2 rounded-xl border border-border bg-card/60 p-3">
                  <legend class="px-1 text-xs font-medium text-muted-foreground">{{ t('mangaCatalog.detail.importModeLabel') }}</legend>
                  <div class="grid grid-cols-2 gap-2" role="radiogroup" :aria-label="t('mangaCatalog.detail.importModeLabel')">
                    <button
                      type="button"
                      role="radio"
                      :aria-checked="splitMode === 'single'"
                      data-testid="manga-mode-single"
                      class="flex flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-start transition-colors"
                      :class="
                        splitMode === 'single'
                          ? 'border-primary bg-primary/10 text-foreground'
                          : 'border-border bg-background text-muted-foreground hover:text-foreground'
                      "
                      @click="selectSingleMode"
                    >
                      <span class="text-xs font-semibold text-foreground">{{ t('mangaCatalog.detail.modeSingle') }}</span>
                      <span class="text-[11px] leading-snug">{{ t('mangaCatalog.detail.modeSingleHint') }}</span>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      :aria-checked="splitMode === 'volumes'"
                      data-testid="manga-mode-volumes"
                      class="flex flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-start transition-colors"
                      :class="
                        splitMode === 'volumes'
                          ? 'border-primary bg-primary/10 text-foreground'
                          : 'border-border bg-background text-muted-foreground hover:text-foreground'
                      "
                      @click="selectVolumesMode"
                    >
                      <span class="text-xs font-semibold text-foreground">{{ t('mangaCatalog.detail.modeVolumes') }}</span>
                      <span class="text-[11px] leading-snug">{{ t('mangaCatalog.detail.modeVolumesHint') }}</span>
                    </button>
                  </div>
                  <div v-if="splitMode === 'volumes'" class="flex flex-col gap-1 pt-1">
                    <div class="flex items-center justify-between gap-3">
                      <label for="manga-chapters-per-volume" class="text-xs font-medium text-foreground">
                        {{ t('mangaCatalog.detail.chaptersPerVolume') }}
                      </label>
                      <input
                        id="manga-chapters-per-volume"
                        type="number"
                        min="1"
                        max="200"
                        :value="chaptersPerVolume"
                        data-testid="manga-chapters-per-volume"
                        class="h-8 w-20 rounded-md border border-input bg-background px-2 text-end text-sm tabular-nums text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        @input="handleChaptersPerVolumeInput"
                      />
                    </div>
                    <p class="text-[11px] leading-snug text-muted-foreground">
                      {{ t('mangaCatalog.detail.chaptersPerVolumeHint', { count: clampedChaptersPerVolume }) }}
                    </p>
                  </div>
                  <label class="flex cursor-pointer items-start gap-2.5 pt-1 text-xs">
                    <input
                      type="checkbox"
                      :checked="downloadToServer"
                      data-testid="manga-download-toggle"
                      class="mt-0.5 size-4 rounded border border-input accent-primary"
                      @change="handleDownloadChange"
                    />
                    <span class="flex flex-col gap-0.5">
                      <span class="font-medium text-foreground">{{ t('mangaCatalog.detail.downloadToServer') }}</span>
                      <span class="text-[11px] leading-snug text-muted-foreground">{{ t('mangaCatalog.detail.downloadToServerHint') }}</span>
                    </span>
                  </label>
                </fieldset>
                <Button
                  class="h-11 w-full text-[15px] aria-disabled:opacity-60"
                  :aria-disabled="adding || undefined"
                  aria-describedby="manga-add-note"
                  data-testid="manga-add"
                  @click="add"
                >
                  <Loader2 v-if="adding" class="motion-safe:animate-spin" aria-hidden="true" />
                  <Library v-else aria-hidden="true" />
                  {{ t(adding ? 'mangaCatalog.detail.adding' : 'mangaCatalog.detail.add') }}
                </Button>
                <p v-if="addError" role="alert" class="text-sm text-destructive">{{ addError }}</p>
                <p id="manga-add-note" class="flex items-start gap-2 text-xs text-muted-foreground">
                  <Lock class="mt-px size-3.5 shrink-0" aria-hidden="true" />{{
                    t(splitMode === 'volumes' ? 'mangaCatalog.detail.addVolumesNote' : 'mangaCatalog.detail.addNote')
                  }}
                </p>
              </template>
              <p v-if="detail?.chapterCount === 0" class="text-xs text-muted-foreground">{{ t('mangaCatalog.detail.noChapters') }}</p>
            </div>

            <p v-if="description" class="leading-relaxed break-words whitespace-pre-line">{{ description }}</p>
            <div v-else-if="loading" class="space-y-2" role="status">
              <span class="sr-only">{{ t('mangaCatalog.detail.loading') }}</span>
              <Skeleton v-for="line in 4" :key="line" class="h-3.5 w-full last:w-2/3" />
            </div>
            <p v-else class="text-muted-foreground">{{ t('mangaCatalog.detail.noDescription') }}</p>

            <ul v-if="title?.genres.length" class="flex flex-wrap gap-1.5" :aria-label="t('mangaCatalog.detail.genres')">
              <li v-for="genre in title.genres" :key="genre" class="chip-genre max-w-full truncate rounded-full px-2.5 py-1 text-xs">{{ genre }}</li>
            </ul>
          </template>
        </div>
      </div>
    </SheetContent>
  </Sheet>
</template>
