import { describe, expect, it, vi, afterEach } from 'vitest';
import { ref, shallowRef } from 'vue';
import type { LogEntry, QueryResult } from './bridge';
import { describeLog, filterLogs, savedQueries } from './logFields';
import { customWindow, entryKey, mergeTail, msToDatetimeLocal, presetWindow, rangePresets } from './logql';
import { useLiveTail } from './useLiveTail';

const line = (text: string, ts = '1'): LogEntry => ({ line: text, ts, labels: {}, stream: 0 });

describe('structured log display', () => {
  it('keeps JSON, nested fields, original whitespace and server severity separate', () => {
    const raw = ' {"message":"timed out","level":"info","details":{"code":503},"user":null} ';
    const entry = { ...line(raw), labels: { level: 'error' } };
    const info = describeLog(entry);
    expect(info.message).toBe('timed out');
    expect(info.level).toBe('error');
    expect(info.data?.fields).toMatchObject({ details: '{"code":503}', user: 'null' });
    expect(entry.line).toBe(raw);
    expect(describeLog(entry)).toBe(info);
  });

  it('decodes escaped quotes and whitespace in complete logfmt records', () => {
    const entry = line('level=warn msg="retry \\"cache\\" now" status=retrying empty= q=a=b');
    expect(describeLog(entry).message).toBe('retry "cache" now');
    expect(describeLog(entry).data?.fields).toMatchObject({ status: 'retrying', empty: '', q: 'a=b' });
  });

  it.each(['', 'request failed id=4', 'level=info msg="unclosed', 'msg=x msg=y', ' {"msg":"broken"', '{"id":9223372036854775807,"msg":"foo"}'])(
    'falls back without changing %s', text => {
      expect(describeLog(line(text))).toMatchObject({ data: null, message: text });
    },
  );

  it('does not present truncated lines as complete records', () => {
    const entry = { ...line('msg=hello level=err'), truncated: true };
    expect(describeLog(entry).message).toBe(entry.line);
  });

  it('filters exact fields in already loaded lines without altering labels', () => {
    const rows = [line('id=420'), line('{"id":42}'), line('id=42'), line('plain text')];
    expect(filterLogs(rows, { key: 'id', value: '42' })).toEqual(rows.slice(1, 3));
    expect(filterLogs(rows, null)).toBe(rows);
    expect(filterLogs(rows, { key: 'toString', value: '' })).toEqual([]);
  });

  it('loads saved queries defensively alongside legacy settings', () => {
    expect(savedQueries(null)).toEqual([]);
    const valid = { name: 'Orders', query: '{app="orders"}' };
    expect(savedQueries([false, null, {}, valid, { ...valid, name: '  ' }])).toEqual([valid]);
  });
});

describe('query time range', () => {
  it.each(rangePresets)('retains the $id window in custom mode', preset => {
    const end = new Date(2026, 10, 10, 12, 15, 32, 456).getTime();
    const w = presetWindow(preset.id, end);
    expect(end - w.startMs).toBe(preset.seconds * 1000);
    expect(customWindow(msToDatetimeLocal(w.startMs), msToDatetimeLocal(end))).toEqual(w);
  });
  it('rejects a reversed range rather than querying an unrelated hour', () => {
    expect(customWindow('2026-05-15T00:00', '2026-05-14T00:00')).toBeNull();
    expect(customWindow('', '')).toBeNull();
  });
});

describe('tail merging', () => {
  it.each([true, false])('orders late lines, preserves ties and bounds the newest records (descending=%s)', desc => {
    const old = [line('a', '9'), line('b', '10'), line('c', '12')];
    if (desc) old.reverse();
    const incoming = [line('late', '8'), line('late 2', '11'), line('d', '12'), line('e', '13')];
    const merged = mergeTail(old, incoming, desc, 4);
    expect(merged.map(row => row.line)).toEqual(desc ? ['e', 'c', 'd', 'late 2'] : ['late 2', 'c', 'd', 'e']);
    expect(mergeTail(old, [], desc, 10)).toBe(old);
  });
  it('does not alias commas and equals inside different stream labels', () => {
    const entry = line('same');
    expect(entryKey({ ...entry, labels: { a: 'x,b=y' } })).not.toBe(entryKey({ ...entry, labels: { a: 'x', b: 'y' } }));
  });
  it('bounds a full buffer when 500 more lines arrive', () => {
    const rows = Array.from({ length: 5500 }, (_, n) => line(String(n), String(n + 1)));
    const merged = mergeTail(rows.slice(0, 5000), rows.slice(5000), false, 5000);
    expect(merged).toEqual(rows.slice(500));
  });
});

describe('live controls', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  function setup() {
    vi.useFakeTimers();
    vi.setSystemTime(100_000); // Match the fixture's overlap window (t = 100s).
    const invoke = vi.fn();
    vi.stubGlobal('window', { dbxPlugin: { invoke } });
    const rows = shallowRef<LogEntry[]>([]);
    const tail = useLiveTail(rows, ref(true), shallowRef<QueryResult | null>(null), ref(''));
    return { rows, tail, invoke };
  }
  it('freezes display without losing incoming lines and stops timers on stop', async () => {
    const { tail, invoke, rows } = setup();
    const first = line('first', '100000000000');
    const second = line('second', '101000000000');
    invoke.mockResolvedValueOnce({ entries: [first] }).mockResolvedValue({ entries: [first, second] });
    tail.startTail('demo', '{app="api"}');
    await vi.advanceTimersByTimeAsync(0);
    tail.pause();
    await vi.advanceTimersByTimeAsync(2200);
    expect(tail.displayed.value).toEqual([first]);
    expect(tail.pending.value).toBe(1);
    expect(rows.value).toEqual([second, first]);
    tail.resume();
    expect(tail.displayed.value).toEqual([second, first]);
    tail.stopLive();
    await vi.advanceTimersByTimeAsync(5000);
    expect(invoke).toHaveBeenCalledTimes(2);
  });
  it('discards stale replies after stop and restart', async () => {
    const { tail, invoke, rows } = setup();
    let release!: (data: unknown) => void;
    invoke.mockReturnValueOnce(new Promise(resolve => { release = resolve; })).mockResolvedValue({ entries: [line('new')] });
    tail.startTail('a', '{app="a"}');
    tail.stopLive();
    tail.startTail('b', '{app="b"}');
    release({ entries: [line('stale')] });
    await vi.advanceTimersByTimeAsync(5);
    expect(rows.value.map(entry => entry.line)).toEqual(['new']);
    expect(vi.getTimerCount()).toBe(1);
    tail.stopLive();
  });
});
