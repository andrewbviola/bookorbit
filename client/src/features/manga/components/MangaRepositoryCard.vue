<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronDown, EyeOff, Folder, KeyRound, Library, Loader2, Lock, Network, Pencil, Puzzle, RefreshCw } from '@lucide/vue'
import type { MangaRepositoryAdmin } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import { sourceOptions, mangaLanguageLabel } from '../lib/sources'
import MangaAdultBadge from './MangaAdultBadge.vue'

const props = defineProps<{ repository: MangaRepositoryAdmin; refreshing: boolean; toggling: boolean }>()
const emit = defineEmits<{ edit: []; refresh: []; extensions: []; toggle: [enabled: boolean] }>()
const { t } = useI18n()

const sourcesId = `manga-repository-sources-${useId()}`
const expanded = ref(false)
const sources = computed(() => sourceOptions([props.repository]))
const state = computed(() => {
  if (!props.repository.enabled) return { label: t('mangaRepositories.state.off'), tone: 'border-border bg-muted text-muted-foreground' }
  return props.repository.sources.length
    ? { label: t('mangaRepositories.state.on'), tone: 'border-success/40 bg-success/10 text-success' }
    : { label: t('mangaRepositories.state.noSources'), tone: 'border-warning/40 bg-warning/10 text-foreground' }
})

function toggleSources() {
  expanded.value = !expanded.value
}
function edit() {
  emit('edit')
}
function refresh() {
  emit('refresh')
}
function openExtensions() {
  emit('extensions')
}
function toggle(enabled: boolean) {
  emit('toggle', enabled)
}
</script>

<template>
  <article class="settings-card" :aria-labelledby="`${sourcesId}-name`" data-testid="manga-repository">
    <div class="flex flex-wrap items-start gap-x-4 gap-y-3 bg-card px-4 py-3.5 md:px-5 md:py-4">
      <span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-primary max-sm:hidden" aria-hidden="true">
        <Library :size="17" />
      </span>
      <div class="min-w-0 flex-1 basis-64">
        <div class="flex flex-wrap items-center gap-2">
          <h3 :id="`${sourcesId}-name`" class="settings-label break-words">{{ repository.name }}</h3>
          <span
            class="inline-flex h-[22px] items-center rounded-full border px-2 text-xs font-medium whitespace-nowrap"
            :class="state.tone"
            data-testid="manga-repository-state"
            >{{ state.label }}</span
          >
        </div>
        <dl class="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
          <dt>{{ t('mangaRepositories.row.server') }}</dt>
          <dd class="font-mono break-all">{{ repository.baseUrl }}</dd>
          <dt>{{ t('mangaRepositories.row.index') }}</dt>
          <dd class="font-mono break-all">{{ repository.indexUrl }}</dd>
        </dl>
        <ul
          v-if="
            repository.hasAuthorization ||
            repository.allowPrivateAddress ||
            repository.adminOnly ||
            repository.libraryName ||
            repository.hideFromRecents
          "
          class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"
        >
          <li v-if="repository.adminOnly" class="flex items-center gap-1.5">
            <Lock class="size-3.5" aria-hidden="true" />{{ t('mangaRepositories.row.adminOnly') }}
          </li>
          <li v-if="repository.libraryName" class="flex items-center gap-1.5">
            <Folder class="size-3.5" aria-hidden="true" />{{ t('mangaRepositories.row.separateLibrary', { name: repository.libraryName }) }}
          </li>
          <li v-if="repository.hideFromRecents" class="flex items-center gap-1.5">
            <EyeOff class="size-3.5" aria-hidden="true" />{{ t('mangaRepositories.row.hiddenFromRecents') }}
          </li>
          <li v-if="repository.hasAuthorization" class="flex items-center gap-1.5">
            <KeyRound class="size-3.5" aria-hidden="true" />{{ t('mangaRepositories.row.headerSaved') }}
          </li>
          <li v-if="repository.allowPrivateAddress" class="flex items-center gap-1.5">
            <Network class="size-3.5" aria-hidden="true" />{{ t('mangaRepositories.row.privateAllowed') }}
          </li>
        </ul>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          :aria-label="t('mangaRepositories.row.extensionsLabel', { name: repository.name })"
          @click="openExtensions"
        >
          <Puzzle aria-hidden="true" />{{ t('mangaRepositories.row.extensions') }}
        </Button>
        <Button
          size="sm"
          variant="outline"
          :disabled="refreshing"
          :aria-label="t('mangaRepositories.row.refreshLabel', { name: repository.name })"
          @click="refresh"
        >
          <Loader2 v-if="refreshing" class="motion-safe:animate-spin" aria-hidden="true" />
          <RefreshCw v-else aria-hidden="true" />
          {{ t('mangaRepositories.row.refresh') }}
        </Button>
        <Button size="icon-sm" variant="outline" :aria-label="t('mangaRepositories.row.edit', { name: repository.name })" @click="edit">
          <Pencil aria-hidden="true" />
        </Button>
        <ToggleSwitch
          class="ms-1"
          :model-value="repository.enabled"
          :disabled="toggling"
          :aria-label="t('mangaRepositories.row.toggle', { name: repository.name })"
          @update:model-value="toggle"
        />
      </div>
    </div>

    <p v-if="!sources.length" class="bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground md:px-5">{{ t('mangaRepositories.row.noSources') }}</p>
    <div v-else>
      <button
        type="button"
        class="flex w-full items-center gap-2 bg-muted/40 px-4 py-2.5 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset md:px-5"
        :aria-expanded="expanded"
        :aria-controls="sourcesId"
        @click="toggleSources"
      >
        {{ t('mangaRepositories.row.sources', { count: sources.length }) }}
        <ChevronDown class="size-3.5 transition-transform motion-reduce:transition-none" :class="expanded && 'rotate-180'" aria-hidden="true" />
      </button>
      <!-- Drawn on demand: a repository can hold hundreds of sources, one per language. -->
      <ul v-if="expanded" :id="sourcesId" class="grid max-h-80 gap-x-6 overflow-y-auto border-t border-border px-4 py-2 sm:grid-cols-2 md:px-5">
        <li v-for="option in sources" :key="option.key" class="flex min-w-0 items-center gap-2 py-1.5 text-sm">
          <span class="truncate text-foreground">{{ option.source.name }}</span>
          <MangaAdultBadge v-if="option.source.nsfw" :label="t('mangaCatalog.sources.adultLabel')" />
          <span class="ms-auto shrink-0 text-xs text-muted-foreground">{{ mangaLanguageLabel(option.source.lang) }}</span>
        </li>
      </ul>
    </div>
  </article>
</template>
