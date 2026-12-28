<script setup lang="ts">
import { useI18n } from 'vue-i18n'

defineProps<{ label: string }>()
const { t } = useI18n()
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center rounded-xs border border-destructive/40 px-1 text-[10px] leading-4 font-semibold text-destructive"
    :title="label"
  >
    <span aria-hidden="true">{{ t('mangaCatalog.sources.adult') }}</span>
    <span class="sr-only">{{ label }}</span>
  </span>
</template>
