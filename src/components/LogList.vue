<script setup lang="ts">
import { computed, ref } from 'vue';
import { serviceKeys, type Correlation, type Investigation } from '../investigation';
import type { LogEntry } from '../bridge';
import type { Messages } from '../i18n';
import { describeLog, filterLogs, type FieldFilter } from '../logFields';
import { formatTimestamp, highlightSegments, varyingLabels } from '../logql';
import Icon from './Icon.vue';
import LogDetails from './LogDetails.vue';

const props = defineProps<{
  entries: LogEntry[];
  terms: { text: string; regex: boolean }[];
  wrap: boolean;
  showLabels: boolean;
  utc: boolean;
  summary: boolean;
  followEnd: boolean;
  t: Messages;
  anchor?: LogEntry | null;
  serviceLabel?: string;
}>();
const emit = defineEmits<{
  filter: [label: string, value: string, operator: '=' | '!='];
  copy: [text: string];
  pause: [];
  inspect: [target: Investigation];
}>();

const pageSize = 300;
const shown = ref(pageSize);
const local = ref<FieldFilter | null>(null);
const filtered = computed(() => filterLogs(props.entries, local.value));
const page = computed(() => props.followEnd ? filtered.value.slice(-shown.value) : filtered.value.slice(0, shown.value));
const remaining = computed(() => filtered.value.length - page.value.length);
const moreLabel = computed(() => props.t.older + '  +' + Math.min(pageSize, remaining.value) + ' / ' + remaining.value);

// Entry objects survive a tail merge. Keep row state keyed by object, even
// for two identical log lines, without retaining evicted entries.
let nextId = 0;
const keys = new WeakMap<LogEntry, number>();
const expanded = ref(new WeakSet<LogEntry>());
function rowId(entry: LogEntry) {
  if (!keys.has(entry)) keys.set(entry, ++nextId);
  return keys.get(entry)!;
}

const columns = computed(() => {
  if (!props.summary || !props.showLabels) return [];
  const names = new Set<string>();
  for (const entry of page.value) for (const key of Object.keys(entry.labels)) names.add(key);
  const cols: { key: string; title: string; keys: readonly string[] }[] = [];
  for (const [aliases, title] of [
    [[props.serviceLabel || 'app', ...serviceKeys], props.serviceLabel && !serviceKeys.includes(props.serviceLabel) ? props.serviceLabel : props.t.app],
    [['env', 'environment', 'namespace', 'cluster'], props.t.environment],
  ] as const) {
    const key = aliases.find(k => names.has(k));
    if (key && !cols.some(col => col.key === key)) cols.push({ key, keys: aliases, title: key === 'namespace' || key === 'cluster' || key === 'job' ? key : title });
  }
  return cols;
});
function cells(entry: LogEntry) {
  return columns.value.map(col => {
    const name = col.keys.find(key => entry.labels[key]) ?? col.key;
    return { name, value: entry.labels[name] ?? '—' };
  });
}
const varying = computed(() => props.summary || !props.showLabels ? [] : varyingLabels(props.entries));
const multiDay = computed(() => {
  const first = filtered.value[0], last = filtered.value.at(-1);
  return first && last && formatTimestamp(first.ts, props.utc).slice(0, 10) !== formatTimestamp(last.ts, props.utc).slice(0, 10);
});

// Cache display work for unchanged rows, including highlighted segments.
const describe = computed(() => {
  const { terms, utc, summary } = props;
  function build(entry: LogEntry) {
    const { level, message } = describeLog(entry);
    const text = summary ? message : entry.line;
    const segments = highlightSegments(text, terms);
    const hidden = terms.length && text !== entry.line && !segments.some(s => s.match)
      && highlightSegments(entry.line, terms).some(s => s.match);
    return { entry, level, segments, hidden, id: rowId(entry), time: formatTimestamp(entry.ts, utc) };
  }
  const cache = new WeakMap<LogEntry, ReturnType<typeof build>>();
  return (entry: LogEntry) => {
    if (!cache.has(entry)) cache.set(entry, build(entry));
    return cache.get(entry)!;
  };
});
const rows = computed(() => page.value.map(describe.value));
function toggle(entry: LogEntry) {
  if (expanded.value.has(entry)) expanded.value.delete(entry);
  else {
    emit('pause');
    expanded.value.add(entry);
  }
}

function inspect(entry: LogEntry, id?: Correlation) {
  if (props.anchor !== undefined) return;
  emit('pause');
  emit('inspect', { entry, id });
}

function context(event: MouseEvent, entry: LogEntry) {
  if (props.anchor !== undefined || event.shiftKey) return;
  event.preventDefault();
  inspect(entry);
}

function selectField(field: FieldFilter | null) {
  local.value = field;
  shown.value = pageSize;
}

function resetPaging() {
  selectField(null);
  expanded.value = new WeakSet();
}

function loadMore() {
  emit('pause');
  shown.value += pageSize;
}
defineExpose({ resetPaging });
</script>

<template>
  <div class="log-list" :class="{ wrap, compact: summary, dated: multiDay }">
    <div v-if="local" class="filter">
      <Icon name="filter" /><span>{{ t.localFilter }} · {{ filtered.length }}/{{ entries.length }}</span>
      <code :title="local.value">{{ local.key }} = {{ local.value }}</code>
      <button type="button" @click="selectField(null)">{{ t.clear }} ×</button>
    </div>
    <div v-if="summary" class="cols grid">
      <span /><span>{{ t.time }} ({{ utc ? 'UTC' : t.local }})</span><span>{{ t.level }}</span>
      <span v-for="col in columns" :key="col.key" class="col" :title="col.key">{{ col.title }}</span>
      <span class="line">{{ t.message }}</span>
    </div>
    <button v-if="followEnd && remaining" type="button" class="more" @click="loadMore">{{ moreLabel }}</button>
    <div v-for="row in rows" :key="row.id" class="row" :class="['level-' + row.level, { anchor: row.entry === anchor }]">
      <div class="summary grid" role="button" tabindex="0" :aria-expanded="expanded.has(row.entry)"
        @contextmenu="context($event, row.entry)" @click="toggle(row.entry)" @keydown.enter.prevent="toggle(row.entry)" @keydown.space.prevent="toggle(row.entry)">
        <Icon :name="expanded.has(row.entry) ? 'down' : 'right'" />
        <span class="time" :title="row.time">{{ summary ? row.time.slice(multiDay ? 5 : 11) : row.time }}</span>
        <span v-if="summary" class="level"><b>{{ row.level === 'unknown' ? '—' : row.level.toUpperCase() }}</b></span>
        <span v-for="(cell, i) in cells(row.entry)" :key="i" class="col" :title="cell.name + '=' + cell.value">{{ cell.value }}</span>
        <span v-if="varying.length" class="chips">
          <template v-for="key in varying" :key="key">
            <span v-if="key in row.entry.labels" class="chip" :title="key + '=' + row.entry.labels[key]">{{ row.entry.labels[key] }}</span>
          </template>
        </span>
        <span class="line"><span v-if="row.hidden" class="hit" :title="t.hidden">● </span><template v-for="(segment, index) in row.segments" :key="index"><mark v-if="segment.match">{{ segment.text }}</mark><template v-else>{{ segment.text }}</template></template><span v-if="row.entry.truncated">…</span></span>
      </div>
      <LogDetails v-if="expanded.has(row.entry)" :entry="row.entry" :t="t" :read-only="anchor !== undefined"
        @inspect="inspect(row.entry, $event)" @field="selectField" @copy="emit('copy', $event)"
        @filter="(key, value, op) => emit('filter', key, value, op)" />
    </div>
    <button v-if="!followEnd && remaining" type="button" class="more" @click="loadMore">{{ moreLabel }}</button>
  </div>
</template>

<style scoped>
.log-list { font: var(--log-size)/1.5 var(--mono); container-type: inline-size; --time-width: 103px; }
.dated { --time-width: 144px; }
.row { border-bottom: 1px solid var(--row-border); content-visibility: auto; contain-intrinsic-size: auto 29px; --tone: var(--muted); }
.level-error { --tone: var(--level-error); }
.level-warn { --tone: var(--level-warn); }
.level-info { --tone: var(--level-info); }
.level-debug, .level-trace { --tone: var(--level-debug); }
.grid { display: flex; gap: 9px; align-items: flex-start; padding: 5px 14px; min-height: 28px; }
.grid > :first-child { flex: 0 0 14px; color: var(--muted); margin-top: 2px; }
.cols { position: sticky; top: 0; z-index: 1; align-items: center; font: 12px var(--sans); color: var(--muted); background: var(--panel); border-bottom: 1px solid var(--border); }
.summary { cursor: pointer; }
.row.anchor { background: color-mix(in srgb, var(--accent) 11%, var(--bg)); box-shadow: inset 3px 0 var(--accent); }
.summary:hover, .summary[aria-expanded=true] { background: var(--hover); }
.summary:focus-visible { outline: 1px solid var(--accent); outline-offset: -1px; }
.time { flex: none; color: var(--muted); white-space: nowrap; }
.compact .grid > :nth-child(2) { flex: 0 0 var(--time-width); }
.compact .grid > :nth-child(3) { flex: 0 0 58px; }
.col { flex: 0 0 82px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.compact .level b { font: 600 11px var(--mono); color: var(--tone); background: color-mix(in srgb, var(--tone) 11%, transparent); border-radius: 4px; padding: 2px 6px; }
.compact .level-error .line { color: var(--tone); }
.chips { display: flex; gap: 4px; max-width: 26%; overflow: hidden; flex: none; }
.chip { padding: 0 5px; overflow: hidden; border-radius: 3px; background: var(--chip-bg); color: var(--label); text-overflow: ellipsis; white-space: nowrap; }
.line { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: pre; }
.wrap .summary .line { white-space: pre-wrap; overflow-wrap: anywhere; }
.log-list:not(.compact) .summary { padding: 2px 8px; border-left: 3px solid var(--tone); }
mark { border-radius: 2px; background: var(--mark-bg); color: inherit; }
.hit { color: var(--level-warn); }
.filter { position: sticky; top: 0; z-index: 2; min-height: 36px; display: flex; align-items: center; gap: 8px; padding: 6px 12px; background: color-mix(in srgb, var(--label) 7%, var(--bg)); font: 12px var(--sans); }
.filter + .cols { top: 36px; }
.filter code { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button { border: 1px solid var(--border); background: var(--input-bg); color: var(--fg); border-radius: 5px; padding: 3px 8px; font: 12px var(--sans); cursor: pointer; }
.more { display: block; margin: 10px auto; }
@container (max-width: 710px) { .grid .col:nth-child(5) { display: none; } }
@container (max-width: 600px) { .grid .col, .chips { display: none; } .grid { padding-inline: 6px; gap: 5px; } }
@container (max-width: 470px) {
  .grid.summary { flex-wrap: wrap; }
  .summary .line { flex-basis: 100%; padding-left: 20px; }
  .cols .line { display: none; }
}
</style>
