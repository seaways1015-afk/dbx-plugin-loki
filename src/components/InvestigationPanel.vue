<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue';
import { call, errorMessage, type QueryResult } from '../bridge';
import type { Messages } from '../i18n';
import { investigate, investigationQuery, serviceKey, type Investigation, type InvestigationResult } from '../investigation';
import { formatTimestamp } from '../logql';
import Icon from './Icon.vue';
import LogList from './LogList.vue';

const props = defineProps<{
  target: Investigation;
  connection: string;
  indexed: string[];
  notice: string;
  preferred: string;
  utc: boolean;
  t: Messages;
}>();
const emit = defineEmits<{ close: []; copy: [text: string] }>();
const panel = ref<HTMLDialogElement>();
const minutes = ref(5);
const attempt = ref(0);
const answer = shallowRef<InvestigationResult>();
const error = ref('');
const query = computed(() => investigationQuery(props.target, props.indexed, props.preferred));
const title = computed(() => props.target.id ? props.t.related : props.t.context);
const anchor = computed(() => answer.value?.rows[answer.value.anchor] ?? null);

const services = computed(() => {
  const names = new Set<string>();
  for (const { labels } of answer.value?.rows ?? []) {
    const key = serviceKey(Object.keys(labels), props.preferred);
    if (key) names.add(labels[key]);
  }
  return names.size;
});

onMounted(() => panel.value?.showModal());
// The dialog owns its requests. Closing it, changing connection or changing
// the radius invalidates the old response without touching the main query.
watch([query, minutes, attempt], async ([q, radius], _, onCleanup) => {
  let stale = false;
  onCleanup(() => { stale = true; });
  error.value = '';
  answer.value = undefined;
  if (!q) return;
  const connection = props.connection;
  try {
    const result = await investigate(props.target, q, radius, props.indexed, form =>
      call<QueryResult>(connection, 'loki/query_range', form));
    if (stale) return;
    answer.value = result;
    await nextTick();
    if (!stale) panel.value?.querySelector('.row.anchor')?.scrollIntoView({ block: 'center' });
  } catch (err) {
    if (!stale) error.value = errorMessage(err);
  }
}, { immediate: true });
</script>

<template>
  <dialog ref="panel" :aria-label="title" @cancel.prevent="emit('close')" @click.self="emit('close')">
    <div class="panel">
      <header>
        <Icon :name="target.id ? 'trace' : 'context'" />
        <strong>{{ title }}</strong>
        <code v-if="target.id" class="id">{{ target.id.key }} = {{ target.id.value }}</code>
        <span>{{ formatTimestamp(target.entry.ts, utc) }} {{ utc ? 'UTC' : t.local }}</span>
        <div class="spacer" />
        <span v-if="notice" role="status">{{ notice }}</span>
        <select v-model.number="minutes" :aria-label="t.timeRadius">
          <option v-for="n in [1, 5, 15]" :key="n" :value="n">± {{ n }} {{ t.minutes }}</option>
        </select>
        <button class="btn small" type="button" autofocus @click="emit('close')"><Icon name="back" />{{ t.back }}</button>
      </header>
      <div class="scope">
        <code v-if="query" :title="query">{{ query }}</code>
        <span v-if="answer && target.id && services">{{ t.services }} · {{ services }}</span>
        <span v-if="answer">{{ answer.rows.length }} {{ t.lines }}</span>
      </div>
      <div v-if="!query" class="pad">{{ t.noScope }}</div>
      <template v-else>
        <div v-if="!target.entry.extraLabels" class="note">{{ t.legacyScope }}</div>
        <div v-if="error" class="error-box">
          {{ error }} <button type="button" class="btn small" @click="attempt++">{{ t.retry }}</button>
        </div>
        <div v-else-if="!answer" class="pad" role="status">{{ t.running }}</div>
        <template v-else>
          <div v-if="answer.limited" class="note">{{ t.truncated }}</div>
          <div v-if="!answer.rows.length" class="pad">{{ t.noResults }}</div>
          <template v-else>
            <div v-if="!anchor" class="note">{{ t.noAnchor }}</div>
            <div class="results">
              <LogList :entries="answer.rows" :terms="[]" :t="t" :anchor="anchor"
                :service-label="preferred" :utc="utc" summary wrap show-labels :follow-end="false"
                @copy="emit('copy', $event)" />
            </div>
          </template>
        </template>
      </template>
    </div>
  </dialog>
</template>

<style scoped>
dialog { width: min(1080px, 96vw); max-width: none; max-height: none; padding: 0; border: 1px solid var(--border); border-radius: 10px; background: var(--bg); color: var(--fg); box-shadow: 0 12px 48px #0003; }
dialog::backdrop { background: #0f172a57; }
.panel { display: flex; flex-direction: column; min-height: min(310px, 60vh); max-height: min(760px, 89vh); }
.panel .results { flex: 1 1 auto; }
.id { flex: 0 1 auto; padding: 3px 7px; background: var(--chip-bg); border-radius: 4px; }
header, .scope { display: flex; align-items: center; gap: 9px; padding: 12px 16px; flex-wrap: wrap; }
header strong { font-size: 15px; }
header span, .scope span { color: var(--muted); font-size: 12px; }
select { border-radius: 5px; padding: 4px; color: inherit; background: var(--input-bg); border: 1px solid var(--border); }
.scope { background: var(--panel); border-block: 1px solid var(--border); padding-block: 9px; }
code { flex: 1; min-width: 0; max-height: 68px; overflow: auto; overflow-wrap: anywhere; font: 12px/1.5 var(--mono); color: var(--label); }
.note { padding: 6px 16px; font-size: 12px; color: var(--level-warn); }
@media (max-width: 620px) {
  header { padding: 10px; gap: 6px; }
  header span { order: 1; flex-basis: 100%; }
  .panel :deep(.summary .col:nth-child(4)) { display: block; flex: 1; }
  .panel :deep(.cols) { display: none; }
}
</style>
