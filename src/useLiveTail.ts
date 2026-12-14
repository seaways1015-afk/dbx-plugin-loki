import { computed, ref, shallowRef, type Ref } from 'vue';
import { call, errorMessage, type LogEntry, type QueryResult } from './bridge';
import { compareNs, LiveCursor, mergeTail, msToNs } from './logql';

const liveIntervalMs = 2000;
const liveBuffer = 5000;
// A failed poll is retried with a growing delay (4, 8, 16, 16, 16 s) before
// live tail gives up, so a short network or Loki hiccup does not stop it.
const liveMaxRetries = 5;
const liveMaxDelayMs = 16_000;

function newestTimestamp(list: LogEntry[]): string {
  let newest = '';
  for (const entry of list) if (!newest || compareNs(entry.ts, newest) > 0) newest = entry.ts;
  return newest;
}

export function useLiveTail(entries: Ref<LogEntry[]>, newestFirst: Ref<boolean>, result: Ref<QueryResult | null>, error: Ref<string>) {
  const live = ref(false);
  const liveFailures = ref(0);
  const frozen = shallowRef<LogEntry[] | null>(null);
  const pending = ref(0);
  const paused = computed(() => frozen.value !== null);
  const displayed = computed(() => frozen.value ?? entries.value);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cursor: LiveCursor | undefined;

  // Keep both the displayed snapshot and the receiving buffer bounded.
  function pause() {
    if (live.value && !paused.value) frozen.value = entries.value;
  }

  function resume() {
    frozen.value = null;
    pending.value = 0;
  }

  function stopLive() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    cursor = undefined;
    live.value = false;
    resume();
  }

  function startTail(connection: string, query: string) {
    stopLive();
    live.value = true;
    liveFailures.value = 0;
    const session = new LiveCursor(newestTimestamp(entries.value) || msToNs(Date.now()), entries.value);
    cursor = session;

    async function poll() {
      try {
        const response = await call<QueryResult>(connection, 'loki/tail', { query, start: session.start }, 30_000);
        if (session !== cursor) return;
        if (response.truncated && result.value && !result.value.truncated) {
          result.value = { ...result.value, truncated: true };
        }
        const fresh = session.accept(response.entries ?? []);
        if (fresh.length) {
          entries.value = mergeTail(entries.value, fresh, newestFirst.value, liveBuffer);
          if (paused.value) pending.value += fresh.length;
        }
        liveFailures.value = 0;
      } catch (err) {
        if (session !== cursor) return;
        if (++liveFailures.value > liveMaxRetries) {
          error.value = errorMessage(err);
          stopLive();
          return;
        }
      }
      timer = setTimeout(poll, Math.min(liveIntervalMs * 2 ** liveFailures.value, liveMaxDelayMs));
    }
    void poll();
  }

  return { live, liveFailures, liveMaxRetries, paused, pending, displayed, pause, resume, startTail, stopLive };
}
