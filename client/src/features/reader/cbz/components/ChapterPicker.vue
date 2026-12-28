<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { List } from '@lucide/vue'
import type { MangaReaderChapter } from '@bookorbit/types'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import ReaderBottomSheet, { type ReaderSheetSnap } from '@/features/reader/shared/components/ReaderBottomSheet.vue'
import ChapterPickerPanel from './ChapterPickerPanel.vue'

const props = defineProps<{
  bookId: number
  currentChapter: MangaReaderChapter
  open: boolean
  /** A phone, where the chapters come up in a sheet rather than beside the button. */
  compact: boolean
}>()

const emit = defineEmits<{
  'update:open': [open: boolean]
  select: [chapterId: number]
}>()

const { t } = useI18n()
const sheetSnap = ref<ReaderSheetSnap>('full')

const buttonClass = 'viewer-btn focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2'

function setOpen(open: boolean) {
  emit('update:open', open)
}

function toggle() {
  setOpen(!props.open)
}

function handleSnapChange(snap: ReaderSheetSnap) {
  sheetSnap.value = snap
}

function handleSelect(chapterId: number) {
  emit('select', chapterId)
}
</script>

<template>
  <template v-if="props.compact">
    <button
      type="button"
      :class="[buttonClass, props.open ? '!bg-muted !text-foreground' : '']"
      :title="t('reader.cbz.chapters.title')"
      :aria-label="t('reader.cbz.chapters.title')"
      :aria-expanded="props.open"
      data-testid="chapter-picker-toggle"
      @click="toggle"
    >
      <List :size="16" />
    </button>
    <ReaderBottomSheet
      :open="props.open"
      :label="t('reader.cbz.chapters.title')"
      :snap="sheetSnap"
      @update:open="setOpen"
      @update:snap="handleSnapChange"
    >
      <ChapterPickerPanel :book-id="props.bookId" :current-chapter="props.currentChapter" @select="handleSelect" />
    </ReaderBottomSheet>
  </template>

  <Popover v-else :open="props.open" @update:open="setOpen">
    <PopoverTrigger as-child>
      <button
        type="button"
        :class="[buttonClass, props.open ? '!bg-muted !text-foreground' : '']"
        :title="t('reader.cbz.chapters.title')"
        :aria-label="t('reader.cbz.chapters.title')"
        data-testid="chapter-picker-toggle"
      >
        <List :size="16" />
      </button>
    </PopoverTrigger>
    <PopoverContent
      align="end"
      side="bottom"
      :side-offset="10"
      class="flex h-[min(80vh,38rem)] w-[26rem] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-xl border-border bg-card p-0 shadow-2xl"
    >
      <ChapterPickerPanel :book-id="props.bookId" :current-chapter="props.currentChapter" @select="handleSelect" />
    </PopoverContent>
  </Popover>
</template>
