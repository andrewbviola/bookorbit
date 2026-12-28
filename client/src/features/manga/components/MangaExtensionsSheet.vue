<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, Download, Loader2, Search } from '@lucide/vue'
import type { MangaExtension, MangaRepositoryAdmin } from '@bookorbit/types'
import LoadErrorPanel from '@/components/LoadErrorPanel.vue'
import PaginationNav from '@/components/PaginationNav.vue'
import { Button } from '@/components/ui/button'
import SettingsEditorSheet from '@/features/settings/components/SettingsEditorSheet.vue'
import { useMangaExtensions } from '../composables/useMangaExtensions'
import { mangaLanguageLabel } from '../lib/sources'
import MangaAdultBadge from './MangaAdultBadge.vue'

const props = defineProps<{
  repository: MangaRepositoryAdmin
  /** Answers with what went wrong, or null once the extension is in. */
  install: (extension: MangaExtension) => Promise<string | null>
}>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()

const { items, total, page, totalPages, search, loading, error, load, goToPage } = useMangaExtensions(computed(() => props.repository.id))
const pending = ref<MangaExtension | null>(null)
const installing = ref(false)
const installError = ref<string | null>(null)
const list = useTemplateRef<HTMLElement>('list')
const confirmBar = useTemplateRef<HTMLElement>('confirmBar')

/** Asked in the footer, as every settings sheet does: a dialog here would slide the list away. */
async function ask(extension: MangaExtension) {
  installError.value = null
  pending.value = extension
  await nextTick()
  confirmBar.value?.querySelector('button')?.focus()
}

async function cancelInstall() {
  const asked = pending.value
  pending.value = null
  await nextTick()
  list.value?.querySelector<HTMLElement>(`[data-extension="${CSS.escape(asked?.pkgName ?? '')}"] button`)?.focus()
}

async function confirmInstall() {
  const extension = pending.value
  if (!extension || installing.value) return
  installing.value = true
  try {
    installError.value = await props.install(extension)
  } finally {
    installing.value = false
    pending.value = null
  }
  if (!installError.value) await load()
  await nextTick()
  list.value?.focus()
}

function changePage(next: number) {
  goToPage(next)
  list.value?.scrollTo?.({ top: 0 })
}
function close() {
  emit('close')
}
</script>

<template>
  <SettingsEditorSheet
    open
    :title="t('mangaRepositories.extensions.title', { name: repository.name })"
    :description="t('mangaRepositories.extensions.description')"
    :busy="installing"
    @cancel="close"
  >
    <div class="relative shrink-0">
      <Search :size="15" class="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <input
        v-model="search"
        type="search"
        autocomplete="off"
        spellcheck="false"
        maxlength="200"
        class="settings-control ps-9 pointer-coarse:text-base"
        :aria-label="t('mangaRepositories.extensions.search')"
        :placeholder="t('mangaRepositories.extensions.search')"
        data-testid="manga-extension-search"
      />
    </div>
    <p v-if="installError" role="alert" class="settings-error-state shrink-0 break-words">{{ installError }}</p>

    <div ref="list" tabindex="-1" class="-mt-2 min-h-0 flex-1 overflow-y-auto outline-none" :aria-busy="loading">
      <LoadErrorPanel v-if="error" :message="error" @retry="load" />
      <p v-else-if="loading && !items.length" role="status" class="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
        <Loader2 class="size-4 motion-safe:animate-spin" aria-hidden="true" />{{ t('mangaRepositories.extensions.loading') }}
      </p>
      <p v-else-if="!items.length" role="status" class="py-10 text-center text-sm text-muted-foreground">
        {{ search.trim() ? t('mangaRepositories.extensions.noMatches', { query: search.trim() }) : t('mangaRepositories.extensions.none') }}
      </p>
      <ul v-else class="divide-y divide-border" :class="loading && 'opacity-60'" :aria-label="t('mangaRepositories.extensions.list')">
        <li
          v-for="extension in items"
          :key="extension.pkgName"
          :data-extension="extension.pkgName"
          class="flex items-center gap-3 py-2.5"
          data-testid="manga-extension"
        >
          <div class="min-w-0 flex-1">
            <p class="flex min-w-0 items-center gap-2">
              <span class="settings-label truncate">{{ extension.name }}</span>
              <MangaAdultBadge v-if="extension.nsfw" :label="t('mangaRepositories.extensions.adultLabel')" />
            </p>
            <p class="settings-hint flex flex-wrap gap-x-2">
              <span>{{ mangaLanguageLabel(extension.lang) }}</span>
              <span v-if="extension.sources.length">{{ t('mangaRepositories.extensions.sources', { count: extension.sources.length }) }}</span>
              <span class="min-w-0 font-mono break-all">{{ extension.pkgName }}</span>
            </p>
          </div>
          <span v-if="extension.installed" class="flex shrink-0 items-center gap-1 text-xs font-medium text-success">
            <Check class="size-3.5" aria-hidden="true" />{{ t('mangaRepositories.extensions.installed') }}
          </span>
          <Button
            v-else
            size="sm"
            variant="outline"
            :disabled="installing"
            :aria-label="t('mangaRepositories.extensions.installName', { name: extension.name })"
            @click="ask(extension)"
          >
            <Download aria-hidden="true" />{{ t('mangaRepositories.extensions.install') }}
          </Button>
        </li>
      </ul>
    </div>

    <template #footer="{ requestClose }">
      <div v-if="pending" ref="confirmBar" class="flex flex-wrap items-center gap-3" data-testid="manga-install-confirm">
        <p role="alert" class="min-w-0 flex-1 basis-56 text-xs">
          <span class="font-medium text-foreground">{{
            t(installing ? 'mangaRepositories.extensions.installing' : 'mangaRepositories.extensions.confirm', { name: pending.name })
          }}</span>
          <span class="ms-1 text-muted-foreground">{{
            t(repository.enabled ? 'mangaRepositories.extensions.consequenceVisible' : 'mangaRepositories.extensions.consequence')
          }}</span>
        </p>
        <div class="ms-auto flex shrink-0 items-center gap-2">
          <Button size="sm" :disabled="installing" @click="confirmInstall">
            <Loader2 v-if="installing" class="motion-safe:animate-spin" aria-hidden="true" />{{ t('mangaRepositories.extensions.install') }}
          </Button>
          <Button size="sm" variant="outline" :disabled="installing" @click="cancelInstall">{{ t('common.cancel') }}</Button>
        </div>
      </div>
      <div v-else class="flex flex-wrap items-center justify-between gap-3">
        <span class="text-xs text-muted-foreground tabular-nums">{{ total ? t('mangaRepositories.extensions.total', { count: total }) : '' }}</span>
        <PaginationNav :page="page" :total-pages="totalPages" @update:page="changePage" />
        <Button size="sm" variant="outline" @click="requestClose">{{ t('common.close') }}</Button>
      </div>
    </template>
  </SettingsEditorSheet>
</template>
