<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronRight, LoaderCircle } from '@lucide/vue'
import type { MangaReaderChapter } from '@bookorbit/types'
import { mangaChapterLabel } from '../lib/manga-position'

const props = defineProps<{
  chapter: MangaReaderChapter
  /** The next chapter is on its way. */
  opening?: boolean
}>()

const emit = defineEmits<{
  open: []
}>()

const { t } = useI18n()
const hasNext = computed(() => props.chapter.nextChapterId !== null)

function handleOpen() {
  emit('open')
}
</script>

<template>
  <div class="flex w-full max-w-md items-center gap-3 rounded-xl border border-border bg-background/95 p-4 shadow-2xl backdrop-blur-md">
    <div class="min-w-0 flex-1">
      <p class="truncate text-sm font-medium text-foreground">
        {{ t('reader.cbz.chapters.endOf', { chapter: mangaChapterLabel(t, props.chapter) }) }}
      </p>
      <p class="text-xs text-muted-foreground">{{ t(hasNext ? 'reader.cbz.chapters.keepScrolling' : 'reader.cbz.chapters.noMore') }}</p>
    </div>
    <button
      v-if="hasNext"
      type="button"
      class="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg bg-primary px-3 text-[13px] font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-60"
      :disabled="props.opening"
      @click="handleOpen"
    >
      <span>{{ t('reader.cbz.chapters.next') }}</span>
      <LoaderCircle v-if="props.opening" :size="15" class="animate-spin" aria-hidden="true" />
      <ChevronRight v-else :size="15" class="rtl:rotate-180" aria-hidden="true" />
    </button>
  </div>
</template>
