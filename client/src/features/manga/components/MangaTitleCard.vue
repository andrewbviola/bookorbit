<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check } from '@lucide/vue'
import type { MangaTitle } from '@bookorbit/types'
import BookCoverArtwork from '@/features/book/components/BookCoverArtwork.vue'
import BookCoverSurface from '@/features/book/components/BookCoverSurface.vue'
import { shelfCover } from '@/features/dashboard/lib/shelf-tiles'
import { mangaCreators } from '../lib/title'

/** Titles stay under the cover at every width: a source's covers are often cropped or carry no readable name. */
const props = defineProps<{ title: MangaTitle; coverUrl: string | null }>()
const emit = defineEmits<{ select: [title: MangaTitle] }>()
const { t } = useI18n()
const cover = shelfCover('portrait')
const creators = computed(() => mangaCreators(props.title))

function select() {
  emit('select', props.title)
}
</script>

<template>
  <button
    type="button"
    aria-haspopup="dialog"
    class="group block w-full rounded-md text-start focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    @click="select"
  >
    <span class="@container relative block motion-safe:transition-transform motion-safe:group-hover:-translate-y-1">
      <BookCoverSurface
        tag="span"
        aria-hidden="true"
        interactive
        is-comic
        display-mode="fill-crop"
        class="block w-full overflow-hidden rounded-md"
        :class="cover.aspect"
      >
        <BookCoverArtwork
          :src="coverUrl"
          :has-cover="coverUrl !== null"
          :title="title.title"
          :author-line="creators || null"
          is-comic
          :seed="`${title.sourceId}:${title.id}`"
          mode="fill-crop"
          :frame-aspect-ratio="cover.ratio"
        />
      </BookCoverSurface>
      <span
        v-if="title.bookId !== null"
        class="absolute start-1.5 top-1.5 z-10 flex size-6 items-center justify-center rounded-full bg-background/95 text-success shadow-sm backdrop-blur-sm"
        :title="t('mangaCatalog.card.inLibrary')"
        data-testid="manga-card-in-library"
      >
        <Check class="size-3.5 stroke-3" aria-hidden="true" />
        <span class="sr-only">{{ t('mangaCatalog.card.inLibrary') }}</span>
      </span>
    </span>
    <span class="mt-1.5 line-clamp-2 h-9 text-xs/4.5 font-medium break-words text-foreground" :title="title.title">{{ title.title }}</span>
    <span class="block h-4 truncate text-[0.7rem]/4 text-muted-foreground">{{ creators }}</span>
  </button>
</template>
