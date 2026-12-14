<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { serviceQuery } from '../investigation';
import type { Messages } from '../i18n';

const props = defineProps<{
  labels: string[];
  active: boolean;
  serviceKey: string;
  draft: string;
  current: string;
  loading: boolean;
  error: string;
  truncated: boolean;
  t: Messages;
  loadValues: (label: string) => Promise<{ values: string[]; truncated: boolean }>;
}>();
const emit = defineEmits<{ pick: [label: string, value: string, operator: '=' | '!=']; retry: []; service: [value: string]; changeKey: [key: string] }>();

const filter = ref('');
const services = ref<boolean>();
const browsing = computed(() => services.value ?? !!props.serviceKey);
const serviceFilter = ref('');
const confirm = ref('');
const open = reactive(new Set<string>());
const expanded = reactive<Record<string, { loading: boolean; values: string[]; truncated: boolean; error: string; filter: string }>>(Object.create(null));

const visible = computed(() => {
  const q = filter.value.trim().toLowerCase();
  return props.labels.filter(label => !q || label.toLowerCase().includes(q));
});

function toggle(label: string) {
  if (open.delete(label)) {
    if (label !== props.serviceKey) delete expanded[label];
    return;
  }
  open.add(label);
  void load(label);
}

async function load(label: string) {
  if (expanded[label] && !expanded[label].error) return;
  expanded[label] = { loading: true, values: [], truncated: false, error: '', filter: '' };
  const state = expanded[label];
  try {
    const result = await props.loadValues(label);
    if (expanded[label] === state) Object.assign(state, { loading: false, values: result.values, truncated: result.truncated });
  } catch (error) {
    if (expanded[label] === state) Object.assign(state, { loading: false, error: error instanceof Error ? error.message : String(error) });
  }
}

const serviceState = computed(() => expanded[props.serviceKey]);
const matches = computed(() => {
  const q = serviceFilter.value.trim().toLowerCase();
  return (serviceState.value?.values ?? []).filter(value => value && value.toLowerCase().includes(q));
});
watch([browsing, () => props.serviceKey, () => props.loading, () => props.active], () => {
  confirm.value = '';
  if (browsing.value && props.active && props.serviceKey && !props.loading && !props.error) void load(props.serviceKey);
}, { immediate: true });
watch(() => props.serviceKey, (_, previous) => {
  if (!open.has(previous)) delete expanded[previous];
  serviceFilter.value = '';
});

watch(() => props.draft, () => { confirm.value = ''; });

function choose(value: string) {
  if (props.draft && props.draft !== serviceQuery(props.serviceKey, value) && confirm.value !== value) {
    confirm.value = value;
    return;
  }
  confirm.value = '';
  emit('service', value);
}

function filtered(label: string): string[] {
  const state = expanded[label];
  const q = state.filter.trim().toLowerCase();
  const values = q ? state.values.filter(value => value.toLowerCase().includes(q)) : state.values;
  return values.slice(0, 500);
}

function reset() {
  open.clear();
  confirm.value = '';
  for (const key of Object.keys(expanded)) delete expanded[key];
}

defineExpose({ reset });
</script>

<template>
  <aside class="labels">
    <div class="labels-head">
      <div class="switch">
        <button type="button" :aria-pressed="browsing" @click="services = true">{{ t.services }}</button>
        <button type="button" :aria-pressed="!browsing" @click="services = false">{{ t.labels }}</button>
      </div>
      <span class="count">{{ browsing ? matches.length : labels.length }}</span>
    </div>
    <template v-if="browsing">
      <select :value="serviceKey" :aria-label="t.serviceLabel" class="search" @change="emit('changeKey', ($event.target as HTMLSelectElement).value)">
        <option disabled value="">{{ t.serviceLabel }}</option>
        <option v-for="label in labels" :value="label" :key="label">{{ label }}</option>
      </select>
      <input v-model="serviceFilter" class="search" type="search" :placeholder="t.findService" :aria-label="t.findService" @input="confirm = ''" />
    </template>
    <input v-else v-model="filter" class="search" type="search" :placeholder="t.filterLabels" />
    <div class="labels-body">
      <div v-if="loading" class="hint">…</div>
      <div v-else-if="error" class="hint error">
        {{ error }}
        <button class="link" type="button" @click="emit('retry')">{{ t.retry }}</button>
      </div>
      <div v-else-if="!labels.length" class="hint">{{ t.noLabels }}</div>
      <div v-if="truncated" class="hint">{{ t.labelsTruncated }}</div>
      <template v-if="browsing && !loading && !error && serviceKey">
        <div v-if="serviceState?.loading" class="hint">{{ t.loadingValues }}</div>
        <div v-else-if="serviceState?.error" class="hint error">
          {{ serviceState.error }} <button type="button" class="link" @click="load(serviceKey)">{{ t.retry }}</button>
        </div>
        <template v-else>
          <div v-if="serviceState?.truncated || matches.length > 500" class="hint">{{ t.valuesTruncated }}</div>
          <div v-if="!matches.length" class="hint">{{ t.noServices }}</div>
          <template v-for="value in matches.slice(0, 500)" :key="value">
            <button class="label-name service" type="button" :aria-current="current === serviceQuery(serviceKey, value)"
              :title="t.runService + ' · ' + value" @click="choose(value)">
              <span class="service-dot" /><span>{{ value }}</span><span>›</span>
            </button>
            <div v-if="draft && confirm === value" class="hint">
              {{ t.replaceDraft }} <button class="link" type="button" @click="choose(value)">{{ t.run }}</button>
            </div>
          </template>
        </template>
      </template>
      <template v-if="!browsing">
        <div v-for="label in visible" :key="label" class="label">
          <button class="label-name" type="button" :aria-expanded="open.has(label)" @click="toggle(label)">
            <span class="chevron" :class="{ open: open.has(label) }">›</span>
            {{ label }}
          </button>
          <div v-if="open.has(label) && expanded[label]" class="values">
            <div v-if="expanded[label].loading" class="hint">{{ t.loadingValues }}</div>
            <div v-else-if="expanded[label].error" class="hint error">{{ expanded[label].error }}</div>
            <template v-else>
              <input v-if="expanded[label].values.length > 8" v-model="expanded[label].filter" class="search small" type="search" :placeholder="t.filterLabels" />
              <div v-for="value in filtered(label)" :key="value" class="value">
                <button class="value-name" type="button" :title="`${label}=&quot;${value}&quot; — ${t.include}`" @click="emit('pick', label, value, '=')">{{ value }}</button>
                <button class="exclude" type="button" :title="t.exclude" :aria-label="t.exclude" @click="emit('pick', label, value, '!=')">≠</button>
              </div>
              <div v-if="expanded[label].truncated" class="hint">{{ t.valuesTruncated }}</div>
            </template>
          </div>
        </div>
      </template>
    </div>
  </aside>
</template>

<style scoped>
.labels {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  border-right: 1px solid var(--border);
  background: var(--panel);
}
.labels-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
}
.count { font-variant-numeric: tabular-nums; }
.switch button { padding-inline: 7px; }
.labels .service { padding: 7px 8px; gap: 8px; }
.labels .service[aria-current=true] { color: var(--label); background: var(--chip-bg); font-weight: 600; }
.service-dot { flex: none; width: 7px; height: 7px; border-radius: 2px; background: var(--label); }
.service > :last-child { margin-left: auto; color: var(--muted); }
select.search { min-width: 0; cursor: pointer; }
.search {
  margin: 0 10px 8px;
  padding: 5px 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--input-bg);
  color: var(--fg);
  font: inherit;
  font-size: 12px;
}
.search.small { margin: 4px 0 4px 18px; width: calc(100% - 26px); }
.search:focus { outline: none; border-color: var(--accent); }
.labels-body { flex: 1; overflow: auto; padding: 0 4px 12px; }
.label-name, .value-name, .exclude, .link {
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
  text-align: left;
}
.label-name {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  padding: 4px 8px;
  border-radius: 4px;
  font-family: var(--mono);
  font-size: 13px;
  color: var(--fg);
  overflow-wrap: anywhere;
}
.label-name:hover, .value:hover { background: var(--hover); }
.chevron { display: inline-block; width: 10px; transition: transform 0.12s; color: var(--muted); }
.chevron.open { transform: rotate(90deg); }
.values { padding-bottom: 4px; }
.value { display: flex; align-items: center; border-radius: 4px; }
.value-name {
  flex: 1;
  min-width: 0;
  padding: 3px 8px 3px 26px;
  overflow: hidden;
  font-family: var(--mono);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.exclude { padding: 2px 8px; color: var(--muted); opacity: 0; }
.value:hover .exclude, .value:focus-within .exclude { opacity: 1; }
@media (hover: none) { .exclude { opacity: 1; } }
.exclude:hover { color: var(--danger); }
.hint { padding: 6px 12px; font-size: 12px; color: var(--muted); }
.hint.error { color: var(--danger); word-break: break-word; }
.link { margin-left: 6px; color: var(--accent); text-decoration: underline; }
</style>
