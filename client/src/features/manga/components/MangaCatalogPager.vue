<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { ChevronLeft, ChevronRight } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { formatNumber } from '@/i18n/formatters'

/** Sources say only whether another page follows, never how many there are. */
const props = defineProps<{ page: number; hasNextPage: boolean }>()
const emit = defineEmits<{ 'update:page': [page: number] }>()
const { t } = useI18n()

function previous() {
  emit('update:page', props.page - 1)
}
function next() {
  emit('update:page', props.page + 1)
}
</script>

<template>
  <nav v-if="page > 1 || hasNextPage" class="flex items-center justify-center gap-3" :aria-label="t('mangaCatalog.pager.label')">
    <Button variant="outline" :disabled="page <= 1" @click="previous">
      <ChevronLeft class="rtl:rotate-180" aria-hidden="true" />{{ t('common.previous') }}
    </Button>
    <span class="text-sm text-muted-foreground tabular-nums" aria-current="page">{{
      t('mangaCatalog.pager.page', { page: formatNumber(page) })
    }}</span>
    <Button variant="outline" :disabled="!hasNextPage" @click="next">
      {{ t('common.next') }}<ChevronRight class="rtl:rotate-180" aria-hidden="true" />
    </Button>
  </nav>
</template>
