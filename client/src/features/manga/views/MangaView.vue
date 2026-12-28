<script setup lang="ts">
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { BookImage, LoaderCircle, Settings2 } from '@lucide/vue'
import { toast } from 'vue-sonner'
import { Permission, type AddMangaTitleOptions, type MangaBrowseMode, type MangaTitle } from '@bookorbit/types'
import EmptyState from '@/components/EmptyState.vue'
import LoadErrorPanel from '@/components/LoadErrorPanel.vue'
import PageTitleRow from '@/components/page-header/PageTitleRow.vue'
import { Button } from '@/components/ui/button'
import { useKeptPage } from '@/composables/useKeptPage'
import { useAuth } from '@/features/auth/composables/useAuth'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import MangaCatalogToolbar from '../components/MangaCatalogToolbar.vue'
import MangaResults from '../components/MangaResults.vue'
import MangaSourcePicker from '../components/MangaSourcePicker.vue'
import MangaTitleSheet from '../components/MangaTitleSheet.vue'
import { mangaCoverUrl, type MangaListRequest } from '../composables/manga-api'
import { useMangaCatalog } from '../composables/useMangaCatalog'
import { useMangaSources } from '../composables/useMangaSources'
import { useMangaTitle, type MangaTitleRef } from '../composables/useMangaTitle'
import { catalogLocation, parseCatalogQuery, type CatalogQuery } from '../lib/catalog-query'
import { rememberedSource, rememberSource } from '../lib/remembered-source'
import { sourceKey, type MangaSourceOption } from '../lib/sources'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const { user } = useAuth()
const { hasPermission } = usePermissions()
const page = useTemplateRef<HTMLElement>('page')
const canManage = computed(() => hasPermission(Permission.ManageAppSettings))

/** The page is kept while the reader looks at a book, so only its own address may change what it lists. */
const query = shallowRef(route.query)
watch(
  () => route.query,
  (next) => {
    if (route.name === 'manga') query.value = next
  },
)
const state = computed(() => parseCatalogQuery(query.value))

const { options, loaded, error: sourcesError, load: loadSources } = useMangaSources()
void loadSources()

const requestedKey = computed(() =>
  state.value.repositoryId === null || state.value.sourceId === null ? null : sourceKey(state.value.repositoryId, state.value.sourceId),
)
const selected = computed(() => options.value.find((option) => option.key === requestedKey.value) ?? null)
const mode = computed<MangaBrowseMode>(() => (state.value.mode === 'latest' && !selected.value?.source.supportsLatest ? 'popular' : state.value.mode))

const listRequest = computed<MangaListRequest | null>(() =>
  selected.value
    ? {
        repositoryId: selected.value.repositoryId,
        sourceId: selected.value.source.id,
        mode: mode.value,
        search: state.value.search,
        page: state.value.page,
      }
    : null,
)
const { items, hasNextPage, loading, error, load: loadTitles, setBook } = useMangaCatalog(listRequest)

const openTitle = computed<MangaTitleRef | null>(() =>
  selected.value && state.value.titleId !== null
    ? { repositoryId: selected.value.repositoryId, sourceId: selected.value.source.id, titleId: state.value.titleId }
    : null,
)
const { detail, loading: loadingDetail, error: detailError, adding, addError, load: loadDetail, add } = useMangaTitle(openTitle, setBook)
/** The sheet lives outside the kept page, so it would stay up over the book it leads to. */
const sheetOpen = computed(() => openTitle.value !== null && route.name === 'manga')
const preview = computed(() => items.value.find((item) => item.id === openTitle.value?.titleId) ?? null)
const openCoverUrl = computed(() => {
  const title = detail.value ?? preview.value
  return title && openTitle.value ? mangaCoverUrl(openTitle.value, title) : null
})

/** Opening a title is a history entry, so Back closes it. One opened by its address has nothing to go back to. */
let openedFromList = false
let lastTitleId: number | null = null

const { visit } = useKeptPage()
watch(visit, () => {
  openedFromList = false
  void loadSources()
})

watch(
  () => state.value.titleId,
  (id) => {
    if (id === null) openedFromList = false
    else lastTitleId = id
  },
  { immediate: true },
)

watch(selected, (option) => {
  if (option) rememberSource(user.value?.id, option.key)
})

/** An address without a source opens the one browsed last, or the only one there is. */
watch(
  [loaded, options, requestedKey],
  () => {
    if (!loaded.value || requestedKey.value !== null || route.name !== 'manga') return
    const saved = rememberedSource(user.value?.id)
    const option = options.value.find((entry) => entry.key === saved) ?? (options.value.length === 1 ? options.value[0] : undefined)
    if (option) void router.replace(address({ repositoryId: option.repositoryId, sourceId: option.source.id }))
  },
  { immediate: true },
)

function address(change: Partial<CatalogQuery>) {
  return { name: 'manga', query: catalogLocation({ ...state.value, mode: mode.value, ...change }) }
}

/** A search carries over, so the same title can be looked up in one source after another. */
function chooseSource(option: MangaSourceOption) {
  if (option.key === selected.value?.key) return
  void router.push(address({ repositoryId: option.repositoryId, sourceId: option.source.id, page: 1, titleId: null }))
}
function chooseMode(next: MangaBrowseMode) {
  if (next !== mode.value) void router.push(address({ mode: next, search: '', page: 1, titleId: null }))
}
function search(text: string) {
  void router.push(address({ mode: text ? 'search' : 'popular', search: text, page: 1, titleId: null }))
}
async function changePage(next: number) {
  await router.push(address({ page: next, titleId: null }))
  await nextTick()
  page.value?.scrollIntoView?.({ block: 'start', behavior: 'instant' })
  page.value?.focus({ preventScroll: true })
}

function showTitle(title: MangaTitle) {
  openedFromList = true
  void router.push(address({ titleId: title.id }))
}
function closeTitle() {
  if (openedFromList) router.back()
  else void router.replace(address({ titleId: null }))
}
/** Closing returns to the card it opened from, which the sheet itself knows nothing about. */
function restoreFocus(event: Event) {
  if (route.name !== 'manga') return
  const card = page.value?.querySelector<HTMLElement>(`[data-manga-title="${lastTitleId}"] button`)
  if (!card) return
  event.preventDefault()
  card.focus({ preventScroll: true })
}

async function addTitle(options?: AddMangaTitleOptions) {
  const title = detail.value?.title ?? ''
  if (await add(options)) toast.success(t('mangaCatalog.detail.added', { title }))
}
</script>

<template>
  <div ref="page" tabindex="-1" class="mx-auto flex w-full max-w-420 flex-col pt-2 pb-6 outline-none">
    <PageTitleRow class="mb-4" :icon="BookImage" :title="t('mangaCatalog.title')">
      <template #facts>
        <span class="truncate max-md:hidden">{{ t('mangaCatalog.tagline') }}</span>
      </template>
      <template v-if="canManage" #actions>
        <Button variant="outline" size="sm" as-child>
          <RouterLink :to="{ name: 'settings-admin-manga' }" :aria-label="t('mangaCatalog.manage')" data-testid="manga-manage">
            <Settings2 aria-hidden="true" /><span class="max-sm:hidden">{{ t('mangaCatalog.manage') }}</span>
          </RouterLink>
        </Button>
      </template>
    </PageTitleRow>

    <EmptyState
      v-if="sourcesError?.kind === 'restricted'"
      icon="ShieldCheck"
      :title="t('mangaCatalog.restricted.title')"
      :hint="t('mangaCatalog.restricted.hint')"
    >
      <template #actions>
        <Button variant="outline" as-child>
          <RouterLink :to="{ name: 'settings-account-restrictions' }">{{ t('mangaCatalog.restricted.action') }}</RouterLink>
        </Button>
      </template>
    </EmptyState>
    <LoadErrorPanel v-else-if="sourcesError" :message="sourcesError.message" @retry="loadSources" />
    <p v-else-if="!loaded" role="status" class="flex items-center gap-2 text-sm text-muted-foreground">
      <LoaderCircle class="size-4 motion-safe:animate-spin" aria-hidden="true" />{{ t('mangaCatalog.loadingSources') }}
    </p>
    <EmptyState
      v-else-if="!options.length"
      icon="BookImage"
      :title="t('mangaCatalog.empty.title')"
      :hint="t(canManage ? 'mangaCatalog.empty.adminHint' : 'mangaCatalog.empty.hint')"
    >
      <template v-if="canManage" #actions>
        <Button as-child>
          <RouterLink :to="{ name: 'settings-admin-manga' }">{{ t('mangaCatalog.empty.action') }}</RouterLink>
        </Button>
      </template>
    </EmptyState>

    <section v-else-if="!selected" class="mx-auto w-full max-w-2xl" aria-labelledby="manga-choose-title" data-testid="manga-choose-source">
      <h2 id="manga-choose-title" class="text-lg font-bold tracking-tight">{{ t('mangaCatalog.sources.choose') }}</h2>
      <p v-if="requestedKey" role="alert" class="mt-1 text-sm text-destructive">{{ t('mangaCatalog.sources.gone') }}</p>
      <p v-else class="mt-1 text-sm text-muted-foreground">{{ t('mangaCatalog.sources.chooseHint') }}</p>
      <div class="mt-4 overflow-hidden rounded-xl border border-border bg-card">
        <MangaSourcePicker class="max-h-[65svh]" :options="options" :selected-key="null" @select="chooseSource" />
      </div>
    </section>

    <template v-else>
      <MangaCatalogToolbar
        class="mb-4"
        :options="options"
        :selected="selected"
        :mode="mode"
        :search="state.search"
        @source="chooseSource"
        @mode="chooseMode"
        @search="search"
      />
      <MangaResults
        :source="{ repositoryId: selected.repositoryId, sourceId: selected.source.id }"
        :items="items"
        :mode="mode"
        :search="state.search"
        :page="state.page"
        :has-next-page="hasNextPage"
        :loading="loading"
        :error="error"
        @select="showTitle"
        @page="changePage"
        @retry="loadTitles"
      />
      <MangaTitleSheet
        :open="sheetOpen"
        :source="selected"
        :preview="preview"
        :detail="detail"
        :cover-url="openCoverUrl"
        :loading="loadingDetail"
        :error="detailError"
        :adding="adding"
        :add-error="addError"
        @close="closeTitle"
        @add="addTitle"
        @retry="loadDetail"
        @closed="restoreFocus"
      />
    </template>
  </div>
</template>
