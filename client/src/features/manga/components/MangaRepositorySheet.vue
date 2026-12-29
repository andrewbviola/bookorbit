<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { TriangleAlert } from '@lucide/vue'
import type { CreateMangaRepository, MangaRepositoryAdmin, UpdateMangaRepository } from '@bookorbit/types'
import SettingsEditorSheet from '@/features/settings/components/SettingsEditorSheet.vue'
import SettingsField from '@/features/settings/components/SettingsField.vue'
import SettingsSection from '@/features/settings/components/SettingsSection.vue'
import SettingsToggleField from '@/features/settings/components/SettingsToggleField.vue'
import { SECRET_INPUT_ATTRS } from '@/lib/secret-input'
import {
  createPayload,
  emptyRepositoryDraft,
  looksPrivate,
  MANGA_REPOSITORY_AUTHORIZATION_MAX,
  MANGA_REPOSITORY_LIBRARY_NAME_MAX,
  MANGA_REPOSITORY_NAME_MAX,
  MANGA_REPOSITORY_URL_MAX,
  repositoryDraft,
  updatePayload,
  validateRepository,
  type RepositoryField,
} from '../lib/repository-form'

/** Mounted for one edit at a time, so what it starts from never changes under the person typing. */
const props = defineProps<{ repository: MangaRepositoryAdmin | null; busy: boolean; error: string | null }>()
const emit = defineEmits<{ create: [payload: CreateMangaRepository]; update: [payload: UpdateMangaRepository]; disconnect: []; cancel: [] }>()
const { t } = useI18n()

const FIELD_IDS: Record<RepositoryField, string> = {
  name: 'manga-repository-name',
  baseUrl: 'manga-repository-server',
  indexUrl: 'manga-repository-index',
  authorization: 'manga-repository-authorization',
}

const initial = props.repository ? repositoryDraft(props.repository) : emptyRepositoryDraft()
const draft = ref({ ...initial })
const attempted = ref(false)

const isNew = computed(() => props.repository === null)
const title = computed(() => props.repository?.name ?? t('mangaRepositories.editor.createTitle'))
const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(initial))
const invalid = computed(() => validateRepository(draft.value, isNew.value))
const errors = computed(() => {
  const shown = attempted.value ? invalid.value : {}
  const text = (field: RepositoryField) => (shown[field] ? t(`mangaRepositories.fieldErrors.${shown[field]}`) : null)
  return { name: text('name'), baseUrl: text('baseUrl'), indexUrl: text('indexUrl'), authorization: text('authorization') }
})
const needsPrivate = computed(() => !draft.value.allowPrivateAddress && looksPrivate(draft.value.baseUrl))
const usesLocalhost = computed(() => /^https?:\/\/(?:localhost|127\.|\[::1\])/i.test(draft.value.baseUrl.trim()))
const keepsHeader = computed(() => props.repository?.hasAuthorization === true && !draft.value.removeAuthorization)
const hasSeparateLibrary = computed(() => draft.value.libraryName.trim().length > 0)

async function save() {
  attempted.value = true
  const first = (Object.keys(FIELD_IDS) as RepositoryField[]).find((field) => invalid.value[field])
  if (first) {
    await nextTick()
    document.getElementById(FIELD_IDS[first])?.focus()
    return
  }
  if (!props.repository) {
    emit('create', createPayload(draft.value))
    return
  }
  const changes = updatePayload(draft.value, props.repository)
  if (Object.keys(changes).length) emit('update', changes)
  else emit('cancel')
}
function removeHeader() {
  draft.value.authorization = ''
  draft.value.removeAuthorization = true
}
function keepHeader() {
  draft.value.removeAuthorization = false
}
function cancel() {
  emit('cancel')
}
function disconnect() {
  emit('disconnect')
}
</script>

<template>
  <SettingsEditorSheet
    open
    :title="title"
    :description="t('mangaRepositories.editor.description')"
    :dirty="dirty"
    :busy="busy"
    :removable="!isNew"
    :remove-label="t('mangaRepositories.editor.disconnect')"
    :remove-confirm="t('mangaRepositories.editor.disconnectConfirm', { name: repository?.name ?? '' })"
    :remove-consequence="t('mangaRepositories.editor.disconnectConsequence')"
    @save="save"
    @cancel="cancel"
    @remove="disconnect"
  >
    <p v-if="error" role="alert" class="settings-error-state break-words">{{ error }}</p>

    <SettingsSection
      :title="t('mangaRepositories.editor.connection')"
      :brief="t(isNew ? 'mangaRepositories.editor.connectionBrief' : 'mangaRepositories.editor.fixedAddresses')"
    >
      <SettingsField
        :label="t('mangaRepositories.editor.name')"
        :input-id="FIELD_IDS.name"
        :brief="t('mangaRepositories.editor.nameHint')"
        :error="errors.name"
        required
      >
        <template #default="{ describedBy, invalid: isInvalid }">
          <input
            :id="FIELD_IDS.name"
            v-model="draft.name"
            class="settings-control"
            autocomplete="off"
            :maxlength="MANGA_REPOSITORY_NAME_MAX"
            :aria-describedby="describedBy"
            :aria-invalid="isInvalid || undefined"
          />
        </template>
      </SettingsField>
      <SettingsField
        :label="t('mangaRepositories.editor.baseUrl')"
        :input-id="FIELD_IDS.baseUrl"
        :brief="isNew ? t('mangaRepositories.editor.baseUrlHint') : undefined"
        :error="errors.baseUrl"
        :required="isNew"
      >
        <template #default="{ describedBy, invalid: isInvalid }">
          <input
            :id="FIELD_IDS.baseUrl"
            v-model="draft.baseUrl"
            type="url"
            class="settings-control font-mono text-[13px] read-only:bg-muted read-only:text-muted-foreground"
            placeholder="http://suwayomi:4567"
            autocomplete="off"
            spellcheck="false"
            :readonly="!isNew"
            :maxlength="MANGA_REPOSITORY_URL_MAX"
            :aria-describedby="describedBy"
            :aria-invalid="isInvalid || undefined"
          />
        </template>
      </SettingsField>
      <SettingsField
        :label="t('mangaRepositories.editor.indexUrl')"
        :input-id="FIELD_IDS.indexUrl"
        :brief="isNew ? t('mangaRepositories.editor.indexUrlHint') : undefined"
        :error="errors.indexUrl"
        :required="isNew"
      >
        <template #default="{ describedBy, invalid: isInvalid }">
          <input
            :id="FIELD_IDS.indexUrl"
            v-model="draft.indexUrl"
            type="url"
            class="settings-control font-mono text-[13px] read-only:bg-muted read-only:text-muted-foreground"
            placeholder="https://example.org/repo/index.min.json"
            autocomplete="off"
            spellcheck="false"
            :readonly="!isNew"
            :maxlength="MANGA_REPOSITORY_URL_MAX"
            :aria-describedby="describedBy"
            :aria-invalid="isInvalid || undefined"
          />
        </template>
      </SettingsField>
    </SettingsSection>

    <SettingsSection :title="t('mangaRepositories.editor.security')">
      <div class="flex flex-col gap-2">
        <SettingsToggleField
          v-model="draft.allowPrivateAddress"
          input-id="manga-repository-private"
          :label="t('mangaRepositories.editor.allowPrivate')"
          :brief="t('mangaRepositories.editor.allowPrivateHint')"
        />
        <div v-if="needsPrivate || (isNew && usesLocalhost)" role="status" class="flex flex-col gap-1.5 ps-[2.875rem] text-xs text-foreground">
          <p v-if="needsPrivate" class="flex items-start gap-1.5" data-testid="manga-private-hint">
            <TriangleAlert class="mt-px size-3.5 shrink-0 text-warning" aria-hidden="true" />{{ t('mangaRepositories.editor.looksPrivate') }}
          </p>
          <p v-if="isNew && usesLocalhost" class="flex items-start gap-1.5" data-testid="manga-localhost-hint">
            <TriangleAlert class="mt-px size-3.5 shrink-0 text-warning" aria-hidden="true" />{{ t('mangaRepositories.editor.localhost') }}
          </p>
        </div>
      </div>
      <SettingsField
        :label="t('mangaRepositories.editor.authorization')"
        :input-id="FIELD_IDS.authorization"
        :brief="t('mangaRepositories.editor.authorizationHint')"
        :error="errors.authorization"
      >
        <template #default="{ describedBy, invalid: isInvalid }">
          <input
            :id="FIELD_IDS.authorization"
            v-model="draft.authorization"
            v-bind="SECRET_INPUT_ATTRS"
            type="text"
            class="settings-control input-secret font-mono text-[13px]"
            :placeholder="keepsHeader ? t('mangaRepositories.editor.authorizationKeep') : undefined"
            :maxlength="MANGA_REPOSITORY_AUTHORIZATION_MAX"
            :aria-describedby="describedBy"
            :aria-invalid="isInvalid || undefined"
          />
        </template>
      </SettingsField>
      <p v-if="repository?.hasAuthorization && !draft.authorization" class="-mt-2 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <template v-if="draft.removeAuthorization">
          <span role="status">{{ t('mangaRepositories.editor.authorizationRemoved') }}</span>
          <button type="button" class="font-medium text-foreground underline underline-offset-2" @click="keepHeader">
            {{ t('mangaRepositories.editor.authorizationUndo') }}
          </button>
        </template>
        <button
          v-else
          type="button"
          class="font-medium text-foreground underline underline-offset-2"
          data-testid="manga-remove-header"
          @click="removeHeader"
        >
          {{ t('mangaRepositories.editor.authorizationRemove') }}
        </button>
      </p>
      <SettingsToggleField
        v-model="draft.enabled"
        input-id="manga-repository-enabled"
        :label="t('mangaRepositories.editor.enabled')"
        :brief="t('mangaRepositories.editor.enabledHint')"
      />
      <SettingsToggleField
        v-model="draft.adminOnly"
        input-id="manga-repository-admin-only"
        :label="t('mangaRepositories.editor.adminOnly')"
        :brief="t('mangaRepositories.editor.adminOnlyHint')"
      />
    </SettingsSection>

    <SettingsSection :title="t('mangaRepositories.editor.librarySection')" :brief="t('mangaRepositories.editor.librarySectionBrief')">
      <SettingsField
        :label="t('mangaRepositories.editor.libraryName')"
        input-id="manga-repository-library-name"
        :brief="t('mangaRepositories.editor.libraryNameHint')"
      >
        <template #default="{ describedBy }">
          <input
            id="manga-repository-library-name"
            v-model="draft.libraryName"
            class="settings-control"
            autocomplete="off"
            :placeholder="t('mangaRepositories.editor.libraryNamePlaceholder')"
            :maxlength="MANGA_REPOSITORY_LIBRARY_NAME_MAX"
            :aria-describedby="describedBy"
          />
        </template>
      </SettingsField>
      <SettingsToggleField
        v-model="draft.hideFromRecents"
        input-id="manga-repository-hide-recents"
        :disabled="!hasSeparateLibrary"
        :label="t('mangaRepositories.editor.hideFromRecents')"
        :brief="t(hasSeparateLibrary ? 'mangaRepositories.editor.hideFromRecentsHint' : 'mangaRepositories.editor.hideFromRecentsRequiresLibrary')"
      />
    </SettingsSection>
  </SettingsEditorSheet>
</template>
