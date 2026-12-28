<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { LoaderCircle, Search, X } from '@lucide/vue'
import { refDebounced } from '@vueuse/core'
import type { MangaReaderChapter } from '@bookorbit/types'
import { formatNumber } from '@/i18n/formatters'
import PaginationNav from '@/components/PaginationNav.vue'
import { useMangaChapters } from '../composables/useMangaChapters'
import { mangaChapterLabel } from '../lib/manga-position'

const SEARCH_DEBOUNCE_MS = 250

const props = defineProps<{
  bookId: number
  currentChapter?: Pick<MangaReaderChapter, 'id' | 'ordinal'>
}>()

const emit = defineEmits<{
  select: [chapterId: number]
}>()

const { t } = useI18n()
const { chapters, total, page, totalPages, loading, failed, load, goToPage, search } = useMangaChapters(
  props.bookId,
  () => props.currentChapter?.ordinal ?? 0,
)

const searchText = ref('')
const settledSearchText = refDebounced(searchText, SEARCH_DEBOUNCE_MS)
const list = useTemplateRef<HTMLElement>('list')

const rows = computed(() =>
  chapters.value.map((chapter) => ({
    id: chapter.id,
    label: mangaChapterLabel(t, chapter),
    details: [chapter.scanlator, chapter.pageCount ? t('reader.cbz.chapters.pages', { count: chapter.pageCount }) : null].filter(Boolean).join(' · '),
    current: chapter.id === props.currentChapter?.id,
  })),
)
const firstLoad = computed(() => loading.value && rows.value.length === 0)

// Each page of chapters opens at its top, except the one holding the open chapter.
async function revealRows() {
  await nextTick()
  const current = list.value?.querySelector('[aria-current="true"]')
  if (current) current.scrollIntoView?.({ block: 'center' })
  else if (list.value) list.value.scrollTop = 0
}

watch(chapters, revealRows)
watch(settledSearchText, (text) => void search(text))
onMounted(load)

function clearSearch() {
  searchText.value = ''
}

function handlePageChange(next: number) {
  void goToPage(next)
}

function handleRetry() {
  void load()
}

function selectChapter(chapterId: number) {
  emit('select', chapterId)
}
</script>

<template>
  <section class="flex min-h-0 flex-1 flex-col text-card-foreground" data-testid="chapter-picker-panel">
    <div class="shrink-0 space-y-2.5 border-b border-border px-4 pt-3 pb-3">
      <h2 class="flex items-baseline gap-2 text-sm font-semibold text-foreground">
        <span>{{ t('reader.cbz.chapters.title') }}</span>
        <span v-if="total > 0" class="text-xs font-medium tabular-nums text-muted-foreground">{{ formatNumber(total) }}</span>
      </h2>
      <div class="relative">
        <Search :size="14" class="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          v-model="searchText"
          type="text"
          enterkeyhint="search"
          autocomplete="off"
          class="h-9 w-full rounded-md border border-border bg-background ps-8 pe-9 text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring md:text-sm"
          :placeholder="t('reader.cbz.chapters.search')"
          :aria-label="t('reader.cbz.chapters.search')"
        />
        <button
          v-if="searchText"
          type="button"
          class="absolute end-1 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          :aria-label="t('reader.cbz.chapters.clearSearch')"
          @click="clearSearch"
        >
          <X :size="14" aria-hidden="true" />
        </button>
      </div>
    </div>

    <div v-if="failed" class="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center" role="alert">
      <p class="text-sm text-foreground">{{ t('reader.cbz.chapters.loadError') }}</p>
      <button
        type="button"
        class="rounded-md border border-border px-3 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        @click="handleRetry"
      >
        {{ t('common.retry') }}
      </button>
    </div>
    <div v-else-if="firstLoad" class="flex flex-1 items-center justify-center py-10 text-muted-foreground" role="status">
      <LoaderCircle :size="22" class="animate-spin" aria-hidden="true" />
      <span class="sr-only">{{ t('reader.cbz.chapters.loading') }}</span>
    </div>
    <p v-else-if="rows.length === 0" class="flex flex-1 items-center justify-center px-6 py-10 text-center text-sm text-muted-foreground">
      {{ t('reader.cbz.chapters.noMatches') }}
    </p>
    <ul
      v-else
      ref="list"
      class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 transition-opacity"
      :class="loading ? 'opacity-60' : ''"
      :aria-busy="loading"
      :aria-label="t('reader.cbz.chapters.title')"
    >
      <li v-for="row in rows" :key="row.id">
        <button
          type="button"
          class="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          :class="row.current ? 'bg-primary/10' : 'hover:bg-muted'"
          :aria-current="row.current ? 'true' : undefined"
          @click="selectChapter(row.id)"
        >
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm" :class="row.current ? 'font-semibold text-primary' : 'text-foreground'">{{ row.label }}</span>
            <span v-if="row.details" class="block truncate text-xs text-muted-foreground">{{ row.details }}</span>
          </span>
          <span v-if="row.current" class="shrink-0 text-[11px] font-semibold text-primary">{{ t('reader.cbz.chapters.current') }}</span>
        </button>
      </li>
    </ul>

    <div v-if="totalPages > 1 && !failed" class="shrink-0 border-t border-border px-2 py-2">
      <PaginationNav :page="page" :total-pages="totalPages" @update:page="handlePageChange" />
    </div>
  </section>
</template>
