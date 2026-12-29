<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, Download, EyeOff, Folder, Loader2, Lock, Search, SlidersHorizontal, Trash2 } from '@lucide/vue'
import type { MangaExtension, MangaRepositoryAdmin, UpdateMangaExtensionSettings } from '@bookorbit/types'
import LoadErrorPanel from '@/components/LoadErrorPanel.vue'
import PaginationNav from '@/components/PaginationNav.vue'
import { Button } from '@/components/ui/button'
import SettingsEditorSheet from '@/features/settings/components/SettingsEditorSheet.vue'
import SettingsToggleField from '@/features/settings/components/SettingsToggleField.vue'
import { useMangaExtensions } from '../composables/useMangaExtensions'
import { MANGA_REPOSITORY_LIBRARY_NAME_MAX } from '../lib/repository-form'
import { mangaLanguageLabel } from '../lib/sources'
import MangaAdultBadge from './MangaAdultBadge.vue'

type PendingAction = { extension: MangaExtension; action: 'install' | 'uninstall' }
interface ExtensionDraft {
  pkgName: string
  extension: MangaExtension
  adminOnly: boolean
  libraryName: string
  hideFromRecents: boolean
}

const props = defineProps<{
  repository: MangaRepositoryAdmin
  /** Answers with what went wrong, or null once the extension is in. */
  install: (extension: MangaExtension) => Promise<string | null>
  /** Answers with what went wrong, or null once the extension is gone. */
  uninstall: (extension: MangaExtension) => Promise<string | null>
  /** Answers with what went wrong, or null once the extension settings are saved. */
  configure: (extension: MangaExtension, payload: UpdateMangaExtensionSettings) => Promise<string | null>
}>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()

const { items, total, page, totalPages, search, loading, error, load, goToPage } = useMangaExtensions(computed(() => props.repository.id))
const pending = ref<PendingAction | null>(null)
const editing = ref<ExtensionDraft | null>(null)
const busy = ref(false)
const actionError = ref<string | null>(null)
const list = useTemplateRef<HTMLElement>('list')
const confirmBar = useTemplateRef<HTMLElement>('confirmBar')

const editingHasLibrary = computed(() => (editing.value?.libraryName.trim().length ?? 0) > 0)

const confirmHeading = computed(() => {
  const current = pending.value
  if (!current) return ''
  if (current.action === 'uninstall') {
    return t(busy.value ? 'mangaRepositories.extensions.removing' : 'mangaRepositories.extensions.removeConfirm', { name: current.extension.name })
  }
  return t(busy.value ? 'mangaRepositories.extensions.installing' : 'mangaRepositories.extensions.confirm', { name: current.extension.name })
})

const confirmBody = computed(() => {
  const current = pending.value
  if (!current) return ''
  if (current.action === 'uninstall') {
    return t(props.repository.enabled ? 'mangaRepositories.extensions.removeConsequenceVisible' : 'mangaRepositories.extensions.removeConsequence')
  }
  return t(props.repository.enabled ? 'mangaRepositories.extensions.consequenceVisible' : 'mangaRepositories.extensions.consequence')
})

/** Asked in the footer, as every settings sheet does: a dialog here would slide the list away. */
async function ask(extension: MangaExtension, action: 'install' | 'uninstall') {
  actionError.value = null
  editing.value = null
  pending.value = { extension, action }
  await nextTick()
  confirmBar.value?.querySelector('button')?.focus()
}

function toggleConfigure(extension: MangaExtension) {
  actionError.value = null
  pending.value = null
  if (editing.value?.pkgName === extension.pkgName) {
    editing.value = null
    return
  }
  const current = extension.settings
  editing.value = {
    pkgName: extension.pkgName,
    extension,
    adminOnly: current?.adminOnly === true,
    libraryName: current?.libraryName ?? '',
    hideFromRecents: current?.hideFromRecents === true,
  }
}

function cancelConfigure() {
  editing.value = null
}

async function saveConfigure() {
  const draft = editing.value
  if (!draft || busy.value) return
  busy.value = true
  actionError.value = null
  const libraryName = draft.libraryName.trim() || null
  try {
    actionError.value = await props.configure(draft.extension, {
      pkgName: draft.pkgName,
      adminOnly: draft.adminOnly,
      libraryName,
      hideFromRecents: libraryName ? draft.hideFromRecents : false,
    })
  } finally {
    busy.value = false
  }
  if (!actionError.value) {
    editing.value = null
    await load()
  }
}

async function cancelPending() {
  const asked = pending.value
  pending.value = null
  await nextTick()
  const selector = asked ? `[data-extension="${CSS.escape(asked.extension.pkgName)}"] button[data-action="${asked.action}"]` : ''
  if (selector) list.value?.querySelector<HTMLElement>(selector)?.focus()
}

async function confirmPending() {
  const current = pending.value
  if (!current || busy.value) return
  busy.value = true
  try {
    actionError.value = current.action === 'uninstall' ? await props.uninstall(current.extension) : await props.install(current.extension)
  } finally {
    busy.value = false
    pending.value = null
  }
  if (!actionError.value) await load()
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
    :busy="busy"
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
    <p v-if="actionError" role="alert" class="settings-error-state shrink-0 break-words">{{ actionError }}</p>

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
          class="flex flex-col gap-2.5 py-2.5"
          data-testid="manga-extension"
        >
          <div class="flex items-center gap-3">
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
              <ul
                v-if="
                  extension.installed && (extension.settings?.adminOnly || extension.settings?.libraryName || extension.settings?.hideFromRecents)
                "
                class="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground"
              >
                <li v-if="extension.settings?.adminOnly" class="flex items-center gap-1">
                  <Lock class="size-3" aria-hidden="true" />{{ t('mangaRepositories.row.adminOnly') }}
                </li>
                <li v-if="extension.settings?.libraryName" class="flex items-center gap-1">
                  <Folder class="size-3" aria-hidden="true" />{{
                    t('mangaRepositories.row.separateLibrary', { name: extension.settings.libraryName })
                  }}
                </li>
                <li v-if="extension.settings?.hideFromRecents" class="flex items-center gap-1">
                  <EyeOff class="size-3" aria-hidden="true" />{{ t('mangaRepositories.row.hiddenFromRecents') }}
                </li>
              </ul>
            </div>
            <div v-if="extension.installed" class="flex shrink-0 items-center gap-1.5">
              <span class="flex items-center gap-1 text-xs font-medium text-success max-sm:hidden">
                <Check class="size-3.5" aria-hidden="true" />{{ t('mangaRepositories.extensions.installed') }}
              </span>
              <Button
                size="icon-sm"
                variant="outline"
                :disabled="busy"
                :aria-label="t('mangaRepositories.extensions.configureName', { name: extension.name })"
                :aria-expanded="editing?.pkgName === extension.pkgName"
                @click="toggleConfigure(extension)"
              >
                <SlidersHorizontal aria-hidden="true" />
              </Button>
              <Button
                size="sm"
                variant="outline"
                :disabled="busy"
                data-action="uninstall"
                :aria-label="t('mangaRepositories.extensions.removeName', { name: extension.name })"
                @click="ask(extension, 'uninstall')"
              >
                <Trash2 aria-hidden="true" />{{ t('mangaRepositories.extensions.remove') }}
              </Button>
            </div>
            <Button
              v-else
              size="sm"
              variant="outline"
              :disabled="busy"
              data-action="install"
              :aria-label="t('mangaRepositories.extensions.installName', { name: extension.name })"
              @click="ask(extension, 'install')"
            >
              <Download aria-hidden="true" />{{ t('mangaRepositories.extensions.install') }}
            </Button>
          </div>

          <div
            v-if="editing && editing.pkgName === extension.pkgName"
            class="flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-3"
            data-testid="manga-extension-settings"
          >
            <SettingsToggleField
              v-model="editing.adminOnly"
              input-id="manga-extension-admin-only"
              :label="t('mangaRepositories.extensions.adminOnly')"
              :brief="t('mangaRepositories.extensions.adminOnlyHint')"
            />
            <div class="flex flex-col gap-1">
              <label for="manga-extension-library-name" class="text-xs font-medium text-foreground">
                {{ t('mangaRepositories.editor.libraryName') }}
              </label>
              <input
                id="manga-extension-library-name"
                v-model="editing.libraryName"
                class="settings-control text-sm"
                autocomplete="off"
                :placeholder="t('mangaRepositories.editor.libraryNamePlaceholder')"
                :maxlength="MANGA_REPOSITORY_LIBRARY_NAME_MAX"
              />
              <p class="text-[11px] text-muted-foreground">{{ t('mangaRepositories.extensions.libraryNameHint') }}</p>
            </div>
            <SettingsToggleField
              v-model="editing.hideFromRecents"
              input-id="manga-extension-hide-recents"
              :disabled="!editingHasLibrary"
              :label="t('mangaRepositories.editor.hideFromRecents')"
              :brief="
                t(editingHasLibrary ? 'mangaRepositories.editor.hideFromRecentsHint' : 'mangaRepositories.editor.hideFromRecentsRequiresLibrary')
              "
            />
            <div class="flex items-center justify-end gap-2">
              <Button size="sm" variant="outline" :disabled="busy" @click="cancelConfigure">{{ t('common.cancel') }}</Button>
              <Button size="sm" :disabled="busy" data-testid="manga-extension-settings-save" @click="saveConfigure">
                <Loader2 v-if="busy" class="motion-safe:animate-spin" aria-hidden="true" />{{ t('common.save') }}
              </Button>
            </div>
          </div>
        </li>
      </ul>
    </div>

    <template #footer="{ requestClose }">
      <div v-if="pending" ref="confirmBar" class="flex flex-wrap items-center gap-3" data-testid="manga-install-confirm">
        <p role="alert" class="min-w-0 flex-1 basis-56 text-xs">
          <span class="font-medium text-foreground">{{ confirmHeading }}</span>
          <span class="ms-1 text-muted-foreground">{{ confirmBody }}</span>
        </p>
        <div class="ms-auto flex shrink-0 items-center gap-2">
          <Button size="sm" :variant="pending.action === 'uninstall' ? 'destructive' : 'default'" :disabled="busy" @click="confirmPending">
            <Loader2 v-if="busy" class="motion-safe:animate-spin" aria-hidden="true" />{{
              t(pending.action === 'uninstall' ? 'mangaRepositories.extensions.remove' : 'mangaRepositories.extensions.install')
            }}
          </Button>
          <Button size="sm" variant="outline" :disabled="busy" @click="cancelPending">{{ t('common.cancel') }}</Button>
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
