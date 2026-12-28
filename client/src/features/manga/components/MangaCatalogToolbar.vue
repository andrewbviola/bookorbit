<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronsUpDown, Search, X } from '@lucide/vue'
import type { MangaBrowseMode } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { MANGA_SEARCH_MAX_LENGTH } from '../lib/catalog-query'
import { mangaLanguageLabel, type MangaSourceOption } from '../lib/sources'
import MangaAdultBadge from './MangaAdultBadge.vue'
import MangaSourcePicker from './MangaSourcePicker.vue'

type ListMode = Exclude<MangaBrowseMode, 'search'>

const props = defineProps<{ options: MangaSourceOption[]; selected: MangaSourceOption; mode: MangaBrowseMode; search: string }>()
const emit = defineEmits<{ source: [option: MangaSourceOption]; mode: [mode: ListMode]; search: [text: string] }>()
const { t } = useI18n()

const choosing = ref(false)
const draft = ref(props.search)
const input = useTemplateRef<HTMLInputElement>('input')
const modes = computed<ListMode[]>(() => (props.selected.source.supportsLatest ? ['popular', 'latest'] : ['popular']))

watch(
  () => props.search,
  (text) => {
    draft.value = text
  },
)

function chooseSource(option: MangaSourceOption) {
  choosing.value = false
  emit('source', option)
}

function chooseMode(mode: ListMode) {
  emit('mode', mode)
}

/** Every search asks the source's own site, so it waits for Enter instead of following each key. */
function submit() {
  const text = draft.value.trim()
  if (text !== props.search) emit('search', text)
}

function clear() {
  draft.value = ''
  if (props.search) emit('search', '')
  input.value?.focus()
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card/60 p-2">
    <Popover v-model:open="choosing">
      <PopoverTrigger as-child>
        <Button
          variant="outline"
          class="min-w-0 justify-start max-md:w-full md:max-w-72"
          :aria-label="t('mangaCatalog.sources.change', { name: selected.source.name })"
          data-testid="manga-source-button"
        >
          <span class="truncate font-semibold">{{ selected.source.name }}</span>
          <MangaAdultBadge v-if="selected.source.nsfw" :label="t('mangaCatalog.sources.adultLabel')" />
          <span class="truncate text-xs font-normal text-muted-foreground">{{ mangaLanguageLabel(selected.source.lang) }}</span>
          <ChevronsUpDown class="ms-auto size-4 text-muted-foreground" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        class="flex max-h-[min(var(--reka-popover-content-available-height),32rem)] w-[30rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden p-0"
      >
        <MangaSourcePicker class="flex-1" :options="options" :selected-key="selected.key" @select="chooseSource" />
      </PopoverContent>
    </Popover>

    <div
      role="group"
      :aria-label="t('mangaCatalog.modes.label')"
      class="flex shrink-0 gap-0.5 rounded-lg border border-border bg-muted p-0.5 max-md:w-full"
    >
      <button
        v-for="entry in modes"
        :key="entry"
        type="button"
        :aria-pressed="mode === entry"
        class="h-7.5 rounded-md px-3 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none max-md:flex-1 pointer-coarse:h-9"
        :class="mode === entry ? 'bg-card font-semibold text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
        @click="chooseMode(entry)"
      >
        {{ t(`mangaCatalog.modes.${entry}`) }}
      </button>
    </div>

    <form role="search" class="flex min-w-0 flex-1 basis-64 gap-2" @submit.prevent="submit">
      <div class="relative min-w-0 flex-1">
        <Search :size="15" class="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          ref="input"
          v-model="draft"
          type="text"
          inputmode="search"
          enterkeyhint="search"
          autocomplete="off"
          :maxlength="MANGA_SEARCH_MAX_LENGTH"
          :aria-label="t('mangaCatalog.search.label', { source: selected.source.name })"
          :placeholder="t('mangaCatalog.search.label', { source: selected.source.name })"
          class="settings-control ps-9 pe-9 pointer-coarse:text-base"
          data-testid="manga-search"
        />
        <button
          v-if="draft"
          type="button"
          class="absolute end-1 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          :aria-label="t('mangaCatalog.search.clear')"
          @click="clear"
        >
          <X :size="15" aria-hidden="true" />
        </button>
      </div>
      <Button type="submit" :disabled="!draft.trim() || draft.trim() === search">{{ t('mangaCatalog.search.submit') }}</Button>
    </form>
  </div>
</template>
