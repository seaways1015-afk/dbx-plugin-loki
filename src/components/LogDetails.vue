<script setup lang="ts">
import { computed, ref } from 'vue';
import type { LogEntry } from '../bridge';
import { describeLog, type FieldFilter } from '../logFields';
import { correlations, type Correlation } from '../investigation';
import type { Messages } from '../i18n';
import Icon from './Icon.vue';

const props = defineProps<{ entry: LogEntry; t: Messages; readOnly?: boolean }>();
const emit = defineEmits<{
  filter: [label: string, value: string, operator: '=' | '!='];
  field: [filter: FieldFilter];
  inspect: [id?: Correlation];
  copy: [text: string];
}>();

const search = ref('');
const ids = computed(() => correlations(props.entry));
const formatted = ref(true);
const data = computed(() => describeLog(props.entry).data);
const pretty = computed(() => {
  if (!formatted.value || !data.value?.json) return props.entry.line;
  try {
    return JSON.stringify(data.value.json, null, 2);
  } catch {
    return props.entry.line;
  }
});
const groups = computed(() => {
  const q = search.value.trim().toLowerCase();
  return [
    { label: true, title: props.t.allLabels, items: props.entry.labels },
    { label: false, title: props.t.fields, items: data.value?.fields ?? {} },
  ].map(group => ({
    ...group,
    rows: Object.entries<string>(group.items).filter(([key, value]) =>
      !q || key.toLowerCase().includes(q) || value.toLowerCase().includes(q)),
  }));
});
</script>

<template>
  <div class="details">
    <div class="actions">
      <input v-model="search" type="search" :placeholder="t.filterFields" :aria-label="t.filterFields" />
      <button v-if="data?.json" type="button" :aria-pressed="formatted" @click="formatted = !formatted">
        {{ formatted ? t.raw : t.formatted }}
      </button>
      <button type="button" @click="emit('copy', entry.line)"><Icon name="copy" />{{ t.copy }}</button>
    </div>
    <div v-if="!readOnly" class="actions investigate">
      <button type="button" @click="emit('inspect')"><Icon name="context" />{{ t.context }}</button>
      <button v-for="id in ids" :key="id.kind + id.value" type="button" :title="t.related + ' · ' + id.value"
        @click="emit('inspect', id)"><Icon name="trace" />{{ t.related }} · {{ id.key }}<code>{{ id.value }}</code></button>
    </div>
    <pre class="full">{{ pretty }}</pre>
    <template v-for="group in groups" :key="group.title">
      <section v-if="group.rows.length">
        <strong>{{ group.title }}</strong>
        <div v-for="[key, value] in group.rows" :key="key" class="pair">
          <div class="tools">
            <template v-if="!readOnly && group.label">
              <button type="button" :title="t.include" :aria-label="t.include + ' ' + key" @click="emit('filter', key, value, '=')">+</button>
              <button type="button" :title="t.exclude" :aria-label="t.exclude + ' ' + key" @click="emit('filter', key, value, '!=')">−</button>
            </template>
            <button v-else-if="!readOnly" type="button" class="field-filter" :title="t.filterField" :aria-label="t.filterField + ' ' + key"
              @click="emit('field', { key, value })"><Icon name="filter" /></button>
            <button type="button" class="copy-field" :title="t.copyValue" :aria-label="t.copyValue + ' ' + key"
              @click="emit('copy', value)"><Icon name="copy" /></button>
          </div>
          <span class="key">{{ key }}</span>
          <span class="value">{{ value }}</span>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.details { padding: 10px 16px 14px; background: var(--details-bg); }
.actions, .tools, button { display: flex; align-items: center; gap: 5px; }
.actions { flex-wrap: wrap; }
button, input { font: 12px var(--sans); border: 1px solid var(--border); color: var(--fg); background: var(--input-bg); padding: 4px 8px; border-radius: 5px; }
input { flex: 1; min-width: 128px; }
button { cursor: pointer; }
button:hover { border-color: var(--accent); color: var(--accent); }
.investigate { margin-top: 7px; }
.investigate button { color: var(--label); max-width: 100%; overflow-wrap: anywhere; }
.investigate code { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.full { margin: 8px 0; max-height: 260px; padding: 10px; overflow: auto; border-radius: 6px; background: var(--input-bg); font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; }
strong { display: block; margin: 9px 0 4px; font: 600 12px var(--sans); color: var(--muted); }
.pair { display: grid; gap: 8px; grid-template-columns: 76px minmax(68px, 19%) minmax(0, 1fr); align-items: start; padding: 2px 0; overflow-wrap: anywhere; }
.tools { gap: 3px; }
.tools button { justify-content: center; width: 22px; height: 21px; padding: 0; }
.key { color: var(--label); }
.value { white-space: pre-wrap; max-height: 90px; overflow: auto; }
</style>
