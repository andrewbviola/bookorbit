<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { MangaBrowseMode, MangaTitle } from '@bookorbit/types'
import EmptyState from '@/components/EmptyState.vue'
import LoadErrorPanel from '@/components/LoadErrorPanel.vue'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { SHELF_COVERS_ACROSS, shelfCover } from '@/features/dashboard/lib/shelf-tiles'
import { mangaCoverUrl, type MangaSourceRef } from '../composables/manga-api'
import MangaCatalogPager from './MangaCatalogPager.vue'
import MangaTitleCard from './MangaTitleCard.vue'

const LOADING_CARDS = 18

const props = defineProps<{
  source: MangaSourceRef
  items: MangaTitle[]
  mode: MangaBrowseMode
  search: string
  page: number
  hasNextPage: boolean
  loading: boolean
  error: string | null
}>()
const emit = defineEmits<{ select: [title: MangaTitle]; page: [page: number]; retry: [] }>()
const { t } = useI18n()
const cover = shelfCover('portrait')

/** An empty first page, an unlucky search and the end of a list each need a different next step. */
const empty = computed(() => {
  if (props.page > 1) return { title: t('mangaCatalog.results.noMore'), hint: t('mangaCatalog.results.noMoreHint') }
  if (props.mode === 'search') {
    return { title: t('mangaCatalog.results.noMatches', { query: props.search }), hint: t('mangaCatalog.results.noMatchesHint') }
  }
  return { title: t('mangaCatalog.results.none'), hint: t('mangaCatalog.results.noneHint') }
})
const summary = computed(() => {
  if (props.loading) return t('mangaCatalog.results.loading')
  if (props.error || !props.items.length) return ''
  return t(`mangaCatalog.results.${props.mode}`, { count: props.items.length, query: props.search })
})

function select(title: MangaTitle) {
  emit('select', title)
}
function changePage(page: number) {
  emit('page', page)
}
function firstPage() {
  emit('page', 1)
}
function retry() {
  emit('retry')
}
</script>

<template>
  <section class="flex flex-col gap-6" :aria-label="t('mangaCatalog.results.label')" :aria-busy="loading">
    <p role="status" class="sr-only">{{ summary }}</p>
    <div v-if="loading" class="@container" aria-hidden="true">
      <div class="flex flex-wrap gap-(--gap) px-1 pt-2" :class="SHELF_COVERS_ACROSS">
        <div v-for="card in LOADING_CARDS" :key="card" :class="cover.tile" data-testid="manga-card-skeleton">
          <Skeleton class="w-full" :class="cover.aspect" />
          <Skeleton class="mt-2 h-3 w-full" />
          <Skeleton class="mt-2 mb-3.5 h-3 w-2/3" />
        </div>
      </div>
    </div>
    <LoadErrorPanel v-else-if="error" :message="error" @retry="retry" />
    <EmptyState v-else-if="!items.length" icon="BookImage" :title="empty.title" :hint="empty.hint">
      <template v-if="page > 1" #actions>
        <Button variant="outline" @click="firstPage">{{ t('mangaCatalog.pager.firstPage') }}</Button>
      </template>
    </EmptyState>
    <div v-else class="@container">
      <ul class="flex flex-wrap gap-(--gap) px-1 pt-2" :class="SHELF_COVERS_ACROSS">
        <li v-for="title in items" :key="title.id" :class="cover.tile" :data-manga-title="title.id">
          <MangaTitleCard :title="title" :cover-url="mangaCoverUrl(source, title)" @select="select" />
        </li>
      </ul>
    </div>
    <MangaCatalogPager v-if="!loading" :page="page" :has-next-page="hasNextPage" @update:page="changePage" />
  </section>
</template>
