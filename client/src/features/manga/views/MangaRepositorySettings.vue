<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import { Info, Library, Loader2, Plus } from '@lucide/vue'
import { toast } from 'vue-sonner'
import {
  Permission,
  type CreateMangaRepository,
  type MangaExtension,
  type MangaRepositoryAdmin,
  type UpdateMangaExtensionSettings,
  type UpdateMangaRepository,
} from '@bookorbit/types'
import LoadErrorPanel from '@/components/LoadErrorPanel.vue'
import { Button } from '@/components/ui/button'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import SettingsEmptyPanel from '@/features/settings/components/SettingsEmptyPanel.vue'
import MangaExtensionsSheet from '../components/MangaExtensionsSheet.vue'
import MangaRepositoryCard from '../components/MangaRepositoryCard.vue'
import MangaRepositorySheet from '../components/MangaRepositorySheet.vue'
import { useMangaRepositoryAdmin } from '../composables/useMangaRepositoryAdmin'

const SETUP_STEPS = ['server', 'repository', 'extensions'] as const

const { t } = useI18n()
const { hasPermission } = usePermissions()
const canManage = computed(() => hasPermission(Permission.ManageAppSettings))
const canManageUsers = computed(() => hasPermission(Permission.ManageUsers))
const { repositories, loading, loadError, load, create, update, refresh, install, uninstall, configureExtension, disconnect } =
  useMangaRepositoryAdmin()

/** `new` while connecting one, an id while editing one. */
const editor = ref<'new' | number | null>(null)
const saving = ref(false)
const editorError = ref<string | null>(null)
const extensionsId = ref<number | null>(null)
const refreshingIds = ref(new Set<number>())
const togglingIds = ref(new Set<number>())
const editing = computed(() => repositories.value.find((repository) => repository.id === editor.value) ?? null)
const extensionsOf = computed(() => repositories.value.find((repository) => repository.id === extensionsId.value) ?? null)

onMounted(() => {
  if (canManage.value) void load()
})

function startConnect() {
  editorError.value = null
  editor.value = 'new'
}
function startEdit(repository: MangaRepositoryAdmin) {
  editorError.value = null
  editor.value = repository.id
}
function closeEditor() {
  editor.value = null
}
function openExtensions(repository: MangaRepositoryAdmin) {
  extensionsId.value = repository.id
}
function closeExtensions() {
  extensionsId.value = null
}

/** A repository without an extension has nothing to browse, so connecting one leads straight to them. */
async function handleCreate(payload: CreateMangaRepository) {
  saving.value = true
  editorError.value = null
  const result = await create(payload)
  saving.value = false
  if (!result.ok) {
    editorError.value = result.message
    return
  }
  closeEditor()
  toast.success(t('mangaRepositories.created', { name: result.repository.name }))
  if (!result.repository.sources.length) openExtensions(result.repository)
}

async function handleUpdate(payload: UpdateMangaRepository) {
  if (!editing.value) return
  saving.value = true
  editorError.value = null
  const result = await update(editing.value.id, payload)
  saving.value = false
  if (!result.ok) {
    editorError.value = result.message
    return
  }
  closeEditor()
  toast.success(t('mangaRepositories.saved', { name: result.repository.name }))
}

async function handleDisconnect() {
  const repository = editing.value
  if (!repository) return
  saving.value = true
  editorError.value = await disconnect(repository.id)
  saving.value = false
  if (editorError.value) return
  closeEditor()
  toast.success(t('mangaRepositories.disconnected', { name: repository.name }))
}

async function track(ids: typeof togglingIds, id: number, run: () => Promise<void>) {
  ids.value = new Set([...ids.value, id])
  await run()
  ids.value = new Set([...ids.value].filter((entry) => entry !== id))
}

function handleToggle(repository: MangaRepositoryAdmin, enabled: boolean) {
  return track(togglingIds, repository.id, async () => {
    const result = await update(repository.id, { enabled })
    if (result.ok) toast.success(t(enabled ? 'mangaRepositories.turnedOn' : 'mangaRepositories.turnedOff', { name: repository.name }))
    else toast.error(result.message)
  })
}

function handleRefresh(repository: MangaRepositoryAdmin) {
  return track(refreshingIds, repository.id, async () => {
    const result = await refresh(repository.id)
    if (result.ok) toast.success(t('mangaRepositories.refreshed', { name: repository.name, count: result.repository.sources.length }))
    else toast.error(result.message)
  })
}

async function handleInstall(extension: MangaExtension): Promise<string | null> {
  if (extensionsId.value === null) return null
  const result = await install(extensionsId.value, extension.pkgName)
  if (!result.ok) return result.message
  toast.success(t('mangaRepositories.extensions.done', { name: extension.name }))
  return null
}

async function handleUninstall(extension: MangaExtension): Promise<string | null> {
  if (extensionsId.value === null) return null
  const result = await uninstall(extensionsId.value, extension.pkgName)
  if (!result.ok) return result.message
  toast.success(t('mangaRepositories.extensions.removed', { name: extension.name }))
  return null
}

async function handleConfigureExtension(extension: MangaExtension, payload: UpdateMangaExtensionSettings): Promise<string | null> {
  if (extensionsId.value === null) return null
  const result = await configureExtension(extensionsId.value, payload)
  if (!result.ok) return result.message
  toast.success(t('mangaRepositories.extensions.settingsSaved', { name: extension.name }))
  return null
}
</script>

<template>
  <div v-if="canManage" class="space-y-5">
    <div v-if="loading" class="settings-loading-state" role="status">
      <Loader2 class="size-5 motion-safe:animate-spin" aria-hidden="true" />
      <span class="sr-only">{{ t('mangaRepositories.loading') }}</span>
    </div>
    <LoadErrorPanel v-else-if="loadError" :message="loadError" @retry="load" />
    <template v-else>
      <SettingsEmptyPanel
        v-if="!repositories.length"
        :title="t('mangaRepositories.empty.title')"
        :body="t('mangaRepositories.empty.body')"
        :note="t('mangaRepositories.empty.note')"
      >
        <template #icon><Library :size="18" /></template>
        <ol class="grid gap-3 md:grid-cols-3">
          <li v-for="(step, index) in SETUP_STEPS" :key="step" class="rounded-lg border border-border bg-card p-4 shadow-xs">
            <h3 class="flex items-center gap-2 text-sm font-medium text-foreground">
              <span
                class="grid size-5 shrink-0 place-items-center rounded-full bg-primary/12 text-xs font-semibold text-primary tabular-nums"
                aria-hidden="true"
                >{{ index + 1 }}</span
              >
              {{ t(`mangaRepositories.empty.steps.${step}`) }}
            </h3>
            <p class="mt-1.5 text-xs leading-relaxed text-muted-foreground">{{ t(`mangaRepositories.empty.steps.${step}Body`) }}</p>
          </li>
        </ol>
        <Button class="mt-4" size="sm" data-testid="manga-connect" @click="startConnect">
          <Plus aria-hidden="true" />{{ t('mangaRepositories.connect') }}
        </Button>
      </SettingsEmptyPanel>

      <section v-else aria-labelledby="manga-repositories-heading" class="space-y-2">
        <div class="flex items-center justify-between gap-3">
          <h2 id="manga-repositories-heading" class="settings-group-label mb-0">{{ t('mangaRepositories.connected') }}</h2>
          <Button size="sm" variant="outline" data-testid="manga-connect" @click="startConnect">
            <Plus aria-hidden="true" />{{ t('mangaRepositories.connect') }}
          </Button>
        </div>
        <ul class="space-y-3">
          <li v-for="repository in repositories" :key="repository.id">
            <MangaRepositoryCard
              :repository="repository"
              :refreshing="refreshingIds.has(repository.id)"
              :toggling="togglingIds.has(repository.id)"
              @edit="startEdit(repository)"
              @refresh="handleRefresh(repository)"
              @extensions="openExtensions(repository)"
              @toggle="handleToggle(repository, $event)"
            />
          </li>
        </ul>
      </section>

      <p class="flex items-start gap-2 text-xs text-muted-foreground">
        <Info class="mt-px size-3.5 shrink-0" aria-hidden="true" />
        <span class="settings-prose">
          {{ t('mangaRepositories.access') }}
          <RouterLink
            v-if="canManageUsers"
            :to="{ name: 'settings-admin-users' }"
            class="font-medium text-foreground underline underline-offset-2"
            data-testid="manga-manage-users"
            >{{ t('mangaRepositories.manageUsers') }}</RouterLink
          >
        </span>
      </p>
    </template>

    <MangaRepositorySheet
      v-if="editor === 'new' || editing"
      :key="editor ?? undefined"
      :repository="editing"
      :busy="saving"
      :error="editorError"
      @create="handleCreate"
      @update="handleUpdate"
      @disconnect="handleDisconnect"
      @cancel="closeEditor"
    />
    <MangaExtensionsSheet
      v-if="extensionsOf"
      :key="extensionsOf.id"
      :repository="extensionsOf"
      :install="handleInstall"
      :uninstall="handleUninstall"
      :configure="handleConfigureExtension"
      @close="closeExtensions"
    />
  </div>
</template>
