<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, Search } from '@lucide/vue'
import { filterSources, groupSources, mangaLanguageLabel, sourceLanguages, type MangaSourceOption } from '../lib/sources'
import MangaAdultBadge from './MangaAdultBadge.vue'

/** One extension can bring a source per language, so a long list is cut and searched rather than scrolled. */
const SHOWN_SOURCES = 100

const props = defineProps<{ options: MangaSourceOption[]; selectedKey: string | null }>()
const emit = defineEmits<{ select: [option: MangaSourceOption] }>()
const { t } = useI18n()

const id = `manga-sources-${useId()}`
const query = ref('')
const language = ref('')
const activeIndex = ref(-1)

const languages = computed(() => sourceLanguages(props.options.map((option) => option.source)))
const matches = computed(() => filterSources(props.options, query.value, language.value))
const shown = computed(() => matches.value.slice(0, SHOWN_SOURCES))
const hiddenCount = computed(() => matches.value.length - shown.value.length)
const indexByKey = computed(() => new Map(shown.value.map((option, index) => [option.key, index])))
const groups = computed(() => groupSources(shown.value))
const activeId = computed(() => (activeIndex.value < 0 ? undefined : optionId(activeIndex.value)))

function optionId(index: number): string {
  return `${id}-option-${index}`
}

function indexOf(option: MangaSourceOption): number {
  return indexByKey.value.get(option.key) ?? -1
}

/** Typing points at the best match, so Enter takes it without an arrow key first. */
watch([query, language], () => {
  activeIndex.value = query.value.trim() && shown.value.length ? 0 : -1
})
watch(shown, (list) => {
  if (activeIndex.value >= list.length) activeIndex.value = list.length - 1
})

async function moveTo(index: number) {
  activeIndex.value = Math.min(Math.max(index, 0), shown.value.length - 1)
  await nextTick()
  if (activeId.value) document.getElementById(activeId.value)?.scrollIntoView?.({ block: 'nearest' })
}

function handleKeydown(event: KeyboardEvent) {
  if (event.isComposing) return
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    const start = activeIndex.value < 0 ? shown.value.findIndex((option) => option.key === props.selectedKey) : activeIndex.value
    void moveTo(start + (event.key === 'ArrowDown' ? 1 : -1))
    return
  }
  if (event.key !== 'Enter') return
  event.preventDefault()
  const option = shown.value[activeIndex.value] ?? (shown.value.length === 1 ? shown.value[0] : undefined)
  if (option) choose(option)
}

function choose(option: MangaSourceOption) {
  emit('select', option)
}
</script>

<template>
  <div class="flex min-h-0 flex-col">
    <div class="flex shrink-0 gap-2 p-3 max-sm:flex-col">
      <div class="relative min-w-0 flex-1">
        <Search :size="15" class="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          v-model="query"
          type="search"
          role="combobox"
          autocomplete="off"
          spellcheck="false"
          aria-expanded="true"
          aria-autocomplete="list"
          :aria-controls="`${id}-list`"
          :aria-activedescendant="activeId"
          :aria-label="t('mangaCatalog.sources.search')"
          :placeholder="t('mangaCatalog.sources.searchPlaceholder')"
          class="settings-control ps-9 pointer-coarse:text-base"
          @keydown="handleKeydown"
        />
      </div>
      <select
        v-if="languages.length > 1"
        v-model="language"
        class="select-field min-w-0 sm:w-44"
        :aria-label="t('mangaCatalog.sources.language')"
        data-testid="manga-source-language"
      >
        <option value="">{{ t('mangaCatalog.sources.allLanguages') }}</option>
        <option v-for="entry in languages" :key="entry.code" :value="entry.code">{{ entry.label }}</option>
      </select>
    </div>

    <p v-if="!shown.length" role="status" class="px-4 pt-2 pb-6 text-center text-sm text-muted-foreground">
      {{ t('mangaCatalog.sources.noMatches') }}
    </p>
    <div
      :id="`${id}-list`"
      role="listbox"
      :aria-label="t('mangaCatalog.sources.list')"
      class="min-h-0 flex-1 overflow-y-auto border-t border-border px-2 pb-2"
      :class="{ hidden: !shown.length }"
    >
      <div v-for="group in groups" :key="group.repositoryId" role="group" :aria-labelledby="`${id}-group-${group.repositoryId}`">
        <div :id="`${id}-group-${group.repositoryId}`" class="px-2 pt-3 pb-1 text-xs font-semibold text-muted-foreground">
          {{ group.repositoryName }}
        </div>
        <div
          v-for="option in group.options"
          :id="optionId(indexOf(option))"
          :key="option.key"
          role="option"
          :aria-selected="option.key === selectedKey"
          class="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-accent pointer-coarse:py-3"
          :class="[
            indexOf(option) === activeIndex && 'bg-accent ring-2 ring-ring ring-inset',
            option.key === selectedKey ? 'font-semibold text-primary' : 'text-foreground',
          ]"
          data-testid="manga-source-option"
          @click="choose(option)"
        >
          <span class="min-w-0 truncate">{{ option.source.name }}</span>
          <MangaAdultBadge v-if="option.source.nsfw" :label="t('mangaCatalog.sources.adultLabel')" />
          <span class="ms-auto shrink-0 ps-2 text-xs font-normal text-muted-foreground">{{ mangaLanguageLabel(option.source.lang) }}</span>
          <Check v-if="option.key === selectedKey" class="size-4 shrink-0" aria-hidden="true" />
        </div>
      </div>
    </div>
    <p v-if="hiddenCount" class="shrink-0 border-t border-border px-4 py-2 text-xs text-muted-foreground">
      {{ t('mangaCatalog.sources.more', { count: hiddenCount }) }}
    </p>
  </div>
</template>
