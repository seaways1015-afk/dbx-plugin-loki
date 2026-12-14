<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { call, errorMessage, loadState, plugin, saveState, type HistogramResult, type LogEntry, type QueryForm, type QueryResult } from './bridge';
import { messages } from './i18n';
import {
  addHistory, addLabelMatcher, customWindow, formatBytes, formatTimestamp, isMetricQuery,
  lineFilterTerms, msToDatetimeLocal, msToNs, presetWindow, rangePresets, type TimeWindow,
} from './logql';
import LabelBrowser from './components/LabelBrowser.vue';
import LogList from './components/LogList.vue';
import LogQLEditor from './components/LogQLEditor.vue';
import MetricView from './components/MetricView.vue';
import VolumeHistogram from './components/VolumeHistogram.vue';
import Icon from './components/Icon.vue';
import QueryLibrary from './components/QueryLibrary.vue';
import { savedQueries, type NamedQuery } from './logFields';
import { serviceKey, serviceQuery, type Investigation } from './investigation';
import InvestigationPanel from './components/InvestigationPanel.vue';
import { useLiveTail } from './useLiveTail';

type Settings = {
  range: string; limit: number; direction: 'backward' | 'forward';
  wrap: boolean; showLabels: boolean; utc: boolean; summary: boolean;
  collapsed: boolean; labelWidth: number; hideLabels: boolean;
};

const locale = ref(window.dbxPlugin?.locale ?? navigator.language);
const t = computed(() => messages(locale.value));
const connectionId = ref('');
const bridgeError = ref('');
const preview = Boolean((window as { __LOKI_PREVIEW__?: boolean }).__LOKI_PREVIEW__);

const query = ref('');
const history = ref<string[]>([]);
const favorites = shallowRef<NamedQuery[]>([]);
const temporary = ref(false);
const menu = ref<'library' | 'display' | null>(null);
const settings = ref<Settings>({
  range: '1h', limit: 1000, direction: 'backward', wrap: false, showLabels: true, utc: false,
  summary: true, collapsed: false, labelWidth: 212, hideLabels: false,
});
const customFrom = ref('');
const customTo = ref('');
const zoomHistory = ref<{ range: string; window: TimeWindow }[]>([]);
const results = ref<HTMLElement>();
const labels = ref<string[]>([]);
const preferredService = ref('');
const service = computed(() => serviceKey(labels.value, preferredService.value));
const investigation = shallowRef<Investigation | null>(null);

const compactPane = window.matchMedia('(max-width: 980px)');
const compact = ref(compactPane.matches);
const drawer = ref(false);
const labelsOpen = computed(() => compact.value ? drawer.value : !settings.value.hideLabels);

function resizeLayout() {
  compact.value = compactPane.matches;
  drawer.value = false;
  menu.value = null;
}

function toggleLabels() {
  if (compact.value) drawer.value = !drawer.value;
  else {
    settings.value.hideLabels = !settings.value.hideLabels;
    saveSettings();
  }
}

function resizeBy(delta: number) {
  settings.value.labelWidth = Math.min(360, Math.max(160, settings.value.labelWidth + delta));
}

function dragPane(event: PointerEvent) {
  if ((event.currentTarget as HTMLElement).hasPointerCapture(event.pointerId)) resizeBy(event.movementX);
}

function closeMenus(event: Event) {
  if (!(event.target as Element)?.closest('.popup-host')) menu.value = null;
}

function escapeMenus() {
  menu.value = null;
  drawer.value = false;
}

const labelsLoading = ref(false);
const labelsError = ref('');
const labelsTruncated = ref(false);

const result = shallowRef<QueryResult | null>(null);
const entries = shallowRef<LogEntry[]>([]);
const histogram = shallowRef<HistogramResult | null>(null);
const resultWindow = ref({ startMs: 0, endMs: 0 });
// Loki returned as many lines as the limit asked for, so more may match.
const limitHit = ref(false);
const loading = ref(false);
const error = ref('');
const notice = ref('');
const ranQuery = ref('');

const newestFirst = computed(() => settings.value.direction === 'backward');
const { live, liveFailures, liveMaxRetries, paused, pending, displayed, pause, resume, startTail, stopLive } =
  useLiveTail(entries, newestFirst, result, error);
// Keep the tail's direction and paging when polling is stopped.
const tailResult = ref(false);
function scrollToLatest() {
  if (results.value) results.value.scrollTop = newestFirst.value ? 0 : results.value.scrollHeight;
}

function followLatest() {
  resume();
  void nextTick(scrollToLatest);
}

watch(displayed, () => {
  if (live.value && !paused.value) scrollToLatest();
}, { flush: 'post' });
function onScroll() {
  const box = results.value;
  if (!live.value || paused.value || !box) return;
  const distance = newestFirst.value ? box.scrollTop : box.scrollHeight - box.clientHeight - box.scrollTop;
  if (distance > 24) pause();
}

let runToken = 0;
let labelsToken = 0;

const labelBrowser = ref<InstanceType<typeof LabelBrowser>>();
const logList = ref<InstanceType<typeof LogList>>();

const terms = computed(() => lineFilterTerms(ranQuery.value));
const canAskAi = computed(() => Boolean(window.dbxPlugin?.capabilities?.ai && window.dbxPlugin?.ai));
const isMetric = computed(() => result.value !== null && result.value.resultType !== 'streams');
const statsLine = computed(() => {
  const stats = result.value?.stats;
  if (!stats) return '';
  const parts: string[] = [];
  if (!isMetric.value) {
    parts.push(`${entries.value.length.toLocaleString()} ${t.value.lines}`);
    if (!tailResult.value && stats.streams) parts.push(`${stats.streams} ${t.value.streams}`);
  } else if (result.value?.series) {
    parts.push(`${result.value.series.length} ${t.value.series}`);
  }
  if (!tailResult.value && stats.bytesProcessed) parts.push(`${formatBytes(stats.bytesProcessed)} ${t.value.processed}`);
  if (!tailResult.value && stats.execTimeSeconds) parts.push(`${(stats.execTimeSeconds * 1000).toFixed(0)} ms`);
  return parts.join(' · ');
});

function currentWindow() {
  return settings.value.range === 'custom' ? customWindow(customFrom.value, customTo.value) : presetWindow(settings.value.range);
}

function windowForm(range = currentWindow()): QueryForm {
  if (!range) throw new Error(t.value.invalidRange);
  return { start: msToNs(range.startMs), end: msToNs(range.endMs) };
}

function saveSettings() {
  void saveState('settings', { ...settings.value });
}

function recordQuery(q: string) {
  history.value = addHistory(history.value, q);
  saveSettings();
  void saveState('history', [...history.value]);
  void saveState('lastQuery', q);
}

let storing = Promise.resolve();
function saveFavorites(items: NamedQuery[]) {
  favorites.value = items;
  storing = storing.then(async () => {
    temporary.value = !await saveState('favorites', items);
  });
}

function changeDirection() {
  saveSettings();
  if (!result.value || isMetric.value) return;
  // A direction toggle must never execute an unsubmitted editor draft.
  if (!tailResult.value && !loading.value && query.value.trim() === ranQuery.value) {
    void run();
    return;
  }
  entries.value = entries.value.slice().reverse();
  if (tailResult.value) followLatest();
  else if (results.value) results.value.scrollTop = 0;
}

async function loadLabels(range = currentWindow()) {
  const connection = connectionId.value;
  if (!connection) return;
  const token = ++labelsToken;
  labelsLoading.value = true;
  labelsError.value = '';
  labelsTruncated.value = false;
  try {
    const response = await call<{ labels: string[] | null; truncated?: boolean }>(connection, 'loki/labels', windowForm(range));
    if (token !== labelsToken) return;
    labels.value = response.labels ?? [];
    labelsTruncated.value = response.truncated ?? false;
    labelBrowser.value?.reset();
  } catch (err) {
    if (token === labelsToken) labelsError.value = errorMessage(err);
  } finally {
    if (token === labelsToken) labelsLoading.value = false;
  }
}

function loadLabelValues(label: string) {
  return call<{ values: string[]; truncated: boolean }>(connectionId.value, 'loki/label_values', { ...windowForm(), label });
}

async function editorValues(label: string): Promise<string[]> {
  return (await loadLabelValues(label)).values;
}

function metricStep(range: { startMs: number; endMs: number }): number {
  return Math.max(1, Math.ceil((range.endMs - range.startMs) / 1000 / 250));
}

async function run(range = currentWindow()) {
  const q = query.value.trim();
  const connection = connectionId.value;
  if (!q || !connection) return;
  if (!range) {
    error.value = t.value.invalidRange;
    return;
  }
  if (q !== ranQuery.value) zoomHistory.value = [];
  stopLive();
  tailResult.value = false;
  const token = ++runToken;
  loading.value = true;
  histogram.value = null;
  error.value = '';
  notice.value = '';
  menu.value = null;
  recordQuery(q);
  try {
    const metric = isMetricQuery(q);
    const form: QueryForm = { ...windowForm(range), query: q, limit: settings.value.limit, direction: settings.value.direction };
    if (metric) form.step = metricStep(range);
    const queryResult = await call<QueryResult>(connection, 'loki/query_range', form);
    if (token !== runToken) return;
    result.value = queryResult;
    const rows = queryResult.entries ?? [];
    entries.value = form.direction === settings.value.direction ? rows : rows.slice().reverse();
    limitHit.value = queryResult.resultType === 'streams' && queryResult.stats.entries >= (form.limit ?? 0);
    resultWindow.value = range;
    ranQuery.value = q;
    logList.value?.resetPaging();
    if (results.value) results.value.scrollTop = 0;
    if (queryResult.resultType === 'streams') {
      void call<HistogramResult>(connection, 'loki/histogram', { ...windowForm(range), query: q })
        .then(volume => {
          if (token === runToken && !live.value) histogram.value = volume;
        })
        .catch(() => { /* The logs remain available when volume is unavailable. */ });
    }
  } catch (err) {
    if (token !== runToken) return;
    // Do not leave the previous query's lines and histogram under the error.
    result.value = null;
    entries.value = [];
    histogram.value = null;
    limitHit.value = false;
    ranQuery.value = '';
    error.value = errorMessage(err);
  } finally {
    if (token === runToken) loading.value = false;
  }
}

function startLive() {
  const q = query.value.trim();
  if (!q || isMetricQuery(q) || !connectionId.value) return;
  ++runToken;
  loading.value = false;
  if (ranQuery.value !== q || isMetric.value) {
    result.value = { resultType: 'streams', entries: [], truncated: false, stats: { streams: 0, entries: 0, bytesProcessed: 0, execTimeSeconds: 0 } };
    entries.value = [];
    ranQuery.value = q;
    resultWindow.value = { startMs: Date.now(), endMs: Date.now() };
    logList.value?.resetPaging();
    recordQuery(q);
  }
  histogram.value = null;
  zoomHistory.value = [];
  error.value = '';
  limitHit.value = false;
  tailResult.value = true;
  startTail(connectionId.value, q);
  followLatest();
}

function openService(value: string) {
  const next = serviceQuery(service.value, value);
  if (!next) return;
  query.value = next;
  drawer.value = false;
  void run();
}

function pickLabel(label: string, value: string, operator: '=' | '!=') {
  query.value = addLabelMatcher(query.value, label, value, operator);
  drawer.value = false;
}

function applyFilterAndRun(label: string, value: string, operator: '=' | '!=') {
  pickLabel(label, value, operator);
  void run();
}

function setCustom(range: TimeWindow) {
  customFrom.value = msToDatetimeLocal(range.startMs);
  customTo.value = msToDatetimeLocal(range.endMs);
}

function refresh(range = currentWindow()) {
  if (!range) {
    error.value = t.value.invalidRange;
    return;
  }
  error.value = '';
  void loadLabels(range);
  if (query.value.trim()) void run(range);
  else saveSettings();
}

function zoom(startMs: number, endMs: number) {
  if (startMs >= endMs) return;
  zoomHistory.value.push({ range: settings.value.range, window: resultWindow.value });
  settings.value.range = 'custom';
  setCustom({ startMs, endMs });
  refresh({ startMs, endMs });
}

function zoomBack() {
  const previous = zoomHistory.value.pop();
  if (!previous) return;
  settings.value.range = previous.range;
  if (previous.range === 'custom') setCustom(previous.window);
  refresh(previous.window);
}

function changeRange(event: Event) {
  const next = (event.target as HTMLSelectElement).value;
  if (next === 'custom') setCustom(presetWindow(settings.value.range, Math.floor(Date.now() / 1000) * 1000));
  settings.value.range = next;
  zoomHistory.value = [];
  if (next !== 'custom') {
    if (ranQuery.value) refresh();
    else { saveSettings(); void loadLabels(); }
  }
}

async function copy(text: string) {
  try {
    const api = plugin();
    if (api.clipboard) await api.clipboard.writeText(text);
    else await navigator.clipboard.writeText(text);
    flash(t.value.copied);
  } catch {
    flash(t.value.copyFailed);
  }
}

let noticeTimer: ReturnType<typeof setTimeout> | undefined;
function flash(message: string) {
  notice.value = message;
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (notice.value = ''), 1800);
}

async function askAi() {
  const api = plugin();
  if (!api.ai) return;
  const visible = displayed.value;
  const sample = visible.slice(0, 150).map(entry => `${formatTimestamp(entry.ts, true)} ${JSON.stringify(entry.labels)} ${entry.line.slice(0, 1000)}`);
  await api.ai.openConversation({
    title: `Loki: ${ranQuery.value.slice(0, 60)}`,
    prompt: t.value.askAiPrompt,
    context: {
      connectionId: connectionId.value,
      query: ranQuery.value,
      range: { from: new Date(resultWindow.value.startMs).toISOString(), to: new Date(tailResult.value ? Date.now() : resultWindow.value.endMs).toISOString() },
      totalLines: visible.length,
      lines: sample,
    },
    mode: 'ask',
  });
}

function useHistory(item: string) {
  query.value = item;
  menu.value = null;
  void run();
}

function applyTheme() {
  const theme = window.dbxPlugin?.theme;
  const root = document.documentElement;
  root.dataset.appearance = theme?.appearance ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  if (theme?.editor?.fontSize) root.style.setProperty('--editor-size', `${theme.editor.fontSize}px`);
  if (theme?.editor?.fontFamily) root.style.setProperty('--mono', theme.editor.fontFamily);
}

function onEnv() {
  locale.value = window.dbxPlugin?.locale ?? locale.value;
  applyTheme();
}

let offContext: (() => void) | undefined;
let disposed = false;

function changeConnection(next: string) {
  if (next === connectionId.value) return;
  ++runToken;
  ++labelsToken;
  stopLive();
  investigation.value = null;
  preferredService.value = '';
  connectionId.value = next;
  zoomHistory.value = [];
  tailResult.value = false;
  menu.value = null;
  labels.value = [];
  labelsLoading.value = false;
  labelsError.value = '';
  drawer.value = false;
  labelsTruncated.value = false;
  result.value = null;
  entries.value = [];
  histogram.value = null;
  resultWindow.value = { startMs: 0, endMs: 0 };
  limitHit.value = false;
  loading.value = false;
  error.value = '';
  notice.value = '';
  ranQuery.value = '';
  void loadLabels();
}

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') escapeMenus();
}

onMounted(async () => {
  applyTheme();
  window.addEventListener('dbx-plugin-env', onEnv);
  compactPane.addEventListener('change', resizeLayout);
  document.addEventListener('pointerdown', closeMenus);
  document.addEventListener('keydown', onKey);

  if (!window.dbxPlugin) {
    bridgeError.value = t.value.notConnectedBody;
    return;
  }
  try {
    await window.dbxPlugin.ready;
  } catch (err) {
    bridgeError.value = errorMessage(err);
    return;
  }
  if (disposed) return;
  onEnv();
  const [savedSettings, savedHistory, savedQuery, savedFavorites] = await Promise.all([
    loadState<Partial<Settings>>('settings'),
    loadState<string[]>('history'),
    loadState<string>('lastQuery'),
    loadState<NamedQuery[]>('favorites'),
  ]);
  if (disposed) return;
  if (savedSettings) settings.value = { ...settings.value, ...savedSettings, range: savedSettings.range === 'custom' ? '1h' : savedSettings.range ?? '1h' };
  favorites.value = savedQueries(savedFavorites);
  temporary.value = !window.dbxPlugin.capabilities?.storage;
  if (savedHistory) history.value = savedHistory;
  if (savedQuery) query.value = savedQuery;
  connectionId.value = window.dbxPlugin.context?.connectionId ?? '';
  offContext = window.dbxPlugin.onContext(context => changeConnection(context.connectionId ?? ''));
  if (connectionId.value) {
    void loadLabels();
    if (query.value) void run();
  }
});

onBeforeUnmount(() => {
  disposed = true;
  ++runToken;
  ++labelsToken;
  stopLive();
  if (noticeTimer) clearTimeout(noticeTimer);
  offContext?.();
  window.removeEventListener('dbx-plugin-env', onEnv);
  compactPane.removeEventListener('change', resizeLayout);
  document.removeEventListener('pointerdown', closeMenus);
  document.removeEventListener('keydown', onKey);
});
</script>

<template>
  <div class="app">
    <div v-if="preview" class="preview-banner">{{ t.preview }}</div>
    <div v-if="!connectionId" class="empty-state">
      <h2>{{ t.notConnectedTitle }}</h2>
      <p>{{ bridgeError || t.notConnectedBody }}</p>
    </div>
    <div v-else :key="connectionId" class="layout" :style="{ '--pane': settings.labelWidth + 'px' }">
      <div v-if="drawer" class="labels-backdrop" @click="drawer = false" />
      <LabelBrowser
        ref="labelBrowser" v-show="labelsOpen"
        class="label-pane"
        :labels="labels"
        :active="labelsOpen"
        :service-key="service"
        :current="ranQuery"
        :draft="query.trim() === ranQuery ? '' : query.trim()"
        @change-key="preferredService = $event"
        @service="openService"
        :loading="labelsLoading"
        :error="labelsError"
        :truncated="labelsTruncated"
        :t="t"
        :load-values="loadLabelValues"
        @pick="pickLabel"
        @retry="loadLabels()"
      />
      <div v-if="labelsOpen && !compact" role="separator" class="resize" tabindex="0" aria-orientation="vertical"
        :aria-label="t.resize" :aria-valuenow="settings.labelWidth" aria-valuemin="160" aria-valuemax="360"
        @pointerdown="($event.currentTarget as HTMLElement).setPointerCapture($event.pointerId)" @pointermove="dragPane"
        @lostpointercapture="saveSettings" @keydown.left.prevent="resizeBy(-12); saveSettings()"
        @keydown.right.prevent="resizeBy(12); saveSettings()" />
      <main class="main">
        <div class="query-bar">
          <button class="btn labels-toggle" type="button" :aria-expanded="labelsOpen" :aria-label="t.labels" :title="t.labels" @click="toggleLabels">
            <Icon name="tag" /><span>{{ t.labels }}</span>
          </button>
          <LogQLEditor v-model="query" :placeholder="'{app=&quot;api&quot;} |= &quot;error&quot;'" :labels="labels" :load-values="editorValues" @run="run()" />
          <div class="query-actions">
            <div class="popup-host">
              <button class="btn history" type="button" :aria-label="t.history + ' / ' + t.saved" :title="t.history + ' / ' + t.saved"
                :aria-expanded="menu === 'library'" @click="menu = menu === 'library' ? null : 'library'">
                <Icon name="history" /><span>{{ t.history }}</span>
              </button>
              <QueryLibrary v-if="menu === 'library'" :t="t" :history="history" :favorites="favorites" :query="query"
                :temporary="temporary" @select="useHistory" @update="saveFavorites" />
            </div>
            <button class="btn" :class="{ live }" type="button" :disabled="!live && (!query.trim() || isMetricQuery(query))"
              :aria-pressed="live" @click="live ? stopLive() : startLive()">
              <Icon :name="live ? 'stop' : 'tail'" />{{ live ? t.stop : t.live }}
            </button>
            <button class="btn primary" type="button" :disabled="loading || !query.trim()" :title="t.runHint" @click="run()">
              <Icon name="run" />{{ loading ? t.running : t.run }}
            </button>
          </div>
        </div>
        <div class="toolbar">
          <label class="field"><Icon name="clock" />
            <select :value="settings.range" :aria-label="t.range" @change="changeRange">
              <option v-for="preset in rangePresets" :key="preset.id" :value="preset.id">{{ t.presets[preset.id] }}</option>
              <option value="custom">{{ t.custom }}</option>
            </select>
          </label>
          <button v-if="zoomHistory.length" class="btn small undo" type="button" @click="zoomBack"><Icon name="back" />{{ t.zoomBack }}</button>
          <label class="field">
            <span>{{ t.limit }}</span>
            <select v-model.number="settings.limit" :aria-label="t.limit" @change="saveSettings">
              <option v-for="n in [100, 500, 1000, 2000, 5000]" :key="n" :value="n">{{ n }}</option>
            </select>
          </label>
          <label class="field">
            <Icon name="sort" />
            <select v-model="settings.direction" :aria-label="t.direction" @change="changeDirection">
              <option value="backward">{{ t.newestFirst }}</option>
              <option value="forward">{{ t.oldestFirst }}</option>
            </select>
          </label>
          <div class="popup-host options">
            <button type="button" class="btn small" :aria-label="t.viewOptions" :title="t.viewOptions"
              :aria-expanded="menu === 'display'" @click="menu = menu === 'display' ? null : 'display'">
              <Icon name="settings" /><span>{{ t.viewOptions }}</span><Icon name="down" />
            </button>
            <div v-if="menu === 'display'" class="popover">
              <label><input v-model="settings.wrap" type="checkbox" @change="saveSettings" />{{ t.wrap }}</label>
              <label><input v-model="settings.showLabels" type="checkbox" @change="saveSettings" />{{ t.showLabels }}</label>
              <label><input v-model="settings.utc" type="checkbox" @change="saveSettings" />{{ t.utc }}</label>
            </div>
          </div>
        </div>
        <div v-if="settings.range === 'custom'" class="custom toolbar">
          <label>{{ t.from }} <input v-model="customFrom" type="datetime-local" step="any" /></label>
          <label>{{ t.to }} <input v-model="customTo" type="datetime-local" step="any" /></label>
          <button class="btn small" type="button" @click="zoomHistory = []; refresh()">{{ t.apply }}</button>
        </div>
        <div v-if="error" class="error-box" role="alert"><b>{{ t.error }}</b> {{ error }}</div>
        <VolumeHistogram
          v-if="histogram && histogram.buckets.length && !live"
          :data="histogram" :start-ms="resultWindow.startMs" :end-ms="resultWindow.endMs"
          :utc="settings.utc" :t="t" :collapsed="settings.collapsed"
          @toggle="settings.collapsed = !settings.collapsed; saveSettings()" @zoom="zoom"
        />

        <div v-if="result" class="stats">
          <strong v-if="!live">{{ t.results }}</strong>
          <span v-else class="live-badge"><span class="dot" />{{ t.liveOn }}</span>
          <span>{{ statsLine }}</span>
          <button v-if="live && !paused" type="button" class="btn small pause" @click="pause"><Icon name="pause" />{{ t.pause }}</button>
          <button v-if="live && paused" type="button" class="btn small resume" @click="followLatest">
            <span v-if="pending">+{{ pending }} {{ t.pending }} · </span>{{ t.jump }}
          </button>
          <span v-if="notice" class="notice" role="status">{{ notice }}</span>
          <div class="spacer" />
          <button v-if="canAskAi && !isMetric && entries.length" class="btn small" type="button" @click="askAi">{{ t.askAi }}</button>
          <div v-if="!isMetric" class="switch">
            <button type="button" :aria-pressed="settings.summary" @click="settings.summary = true; saveSettings()">{{ t.summary }}</button>
            <button type="button" :aria-pressed="!settings.summary" @click="settings.summary = false; saveSettings()">{{ t.raw }}</button>
          </div>
        </div>
        <div v-if="live && query.trim() !== ranQuery" class="plain-note">{{ t.liveQuery }} <code>{{ ranQuery }}</code></div>
        <div v-if="live && liveFailures" class="warn">{{ t.liveRetrying }} ({{ liveFailures }}/{{ liveMaxRetries }})</div>
        <div v-if="result?.truncated" class="warn">{{ t.truncated }}</div>
        <div v-else-if="limitHit && !live" class="warn">{{ t.limitReached }}</div>

        <div ref="results" class="results" @scroll="onScroll">
          <div v-if="!result && !loading && !error" class="empty-state inline">
            <h3>{{ t.emptyTitle }}</h3>
            <p>{{ t.emptyBody }}</p>
          </div>
          <MetricView v-else-if="result && isMetric" :result="result" :utc="settings.utc" :t="t" />
          <div v-else-if="result && !entries.length && !live" class="hint pad">{{ t.noResults }}</div>
          <LogList v-else-if="result" ref="logList" :entries="displayed" :terms="terms" :wrap="settings.wrap"
            :summary="settings.summary" :service-label="preferredService" :show-labels="settings.showLabels" :utc="settings.utc" :t="t"
            :follow-end="tailResult && !newestFirst" @pause="pause" @inspect="investigation = $event"
            @filter="applyFilterAndRun" @copy="copy" />
        </div>
      </main>
      <InvestigationPanel v-if="investigation" :target="investigation" :connection="connectionId"
        :indexed="labels" :preferred="service" :utc="settings.utc" :t="t"
        @close="investigation = null" @copy="copy" :notice="notice" />
    </div>
  </div>
</template>

<style>
:root {
  --bg: var(--color-background, #ffffff);
  --fg: var(--color-foreground, #17253c);
  --panel: var(--color-card, #fafafa);
  --muted: var(--color-muted-foreground, #657083);
  --border: var(--color-border, #dfe5ec);
  --row-border: color-mix(in srgb, var(--border) 55%, transparent);
  --hover: color-mix(in srgb, var(--fg) 5%, transparent);
  --input-bg: var(--color-background, #ffffff);
  --accent: var(--color-primary, #2563eb);
  --accent-fg: var(--color-primary-foreground, #ffffff);
  --danger: var(--color-destructive, #dc2626);
  --radius: var(--radius-md, 6px);
  --sans: var(--font-sans, Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif);
  --mono: var(--font-mono, ui-monospace, 'JetBrains Mono', SFMono-Regular, Menlo, Consolas, monospace);
  --editor-size: 13px;
  --log-size: 13px;
  --label: #7c3aed;
  --chip-bg: color-mix(in srgb, #7c3aed 9%, transparent);
  --mark-bg: color-mix(in srgb, #f59e0b 38%, transparent);
  --details-bg: color-mix(in srgb, var(--fg) 3%, transparent);
  --level-error: #bc303c;
  --level-warn: #9f5900;
  --level-info: #12765e;
  --level-debug: #49649b;
  --level-unknown: color-mix(in srgb, var(--fg) 15%, transparent);
  --lq-string: #0a7d3e;
  --lq-number: #b45309;
  --lq-keyword: #1d4ed8;
  --lq-operator: #be185d;
  --lq-label: #7c3aed;
  --lq-comment: #71717a;
  color-scheme: light;
}
:root[data-appearance='dark'] {
  --bg: var(--color-background, #18181b);
  --fg: var(--color-foreground, #e4e4e7);
  --panel: var(--color-card, #1f1f23);
  --muted: var(--color-muted-foreground, #a1a1aa);
  --border: var(--color-border, #2e2e33);
  --input-bg: var(--color-background, #131316);
  --label: #c4a5ff;
  --chip-bg: color-mix(in srgb, #c4a5ff 14%, transparent);
  --mark-bg: color-mix(in srgb, #f59e0b 35%, transparent);
  --lq-string: #7ee2a8;
  --lq-number: #fbbf72;
  --lq-keyword: #8cb4ff;
  --lq-operator: #f78fc4;
  --lq-label: #c4a5ff;
  --lq-comment: #8b8b94;
  --level-error: #ff9097;
  --level-info: #5ddbb6;
  --level-debug: #a5befb;
  --level-warn: #ffbf68;
  color-scheme: dark;
}
* { box-sizing: border-box; }
html, body, #app { height: 100%; margin: 0; }
body { background: var(--bg); color: var(--fg); font-family: var(--sans); font-size: 13px; font-variant-ligatures: none; }
</style>

<style src="./workbench.css"></style>
