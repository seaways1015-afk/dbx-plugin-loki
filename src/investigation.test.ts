import { describe, expect, it, vi } from 'vitest';
import type { LogEntry, QueryForm, QueryResult } from './bridge';
import {
  correlations, investigate, investigationQuery, serviceKey, serviceQuery, type Investigation,
} from './investigation';

const ts = 1_800_000_000_123_456_789n;
function line(message: string, delta = 0n, labels = { app: 'orders', env: 'prod' }): LogEntry {
  return { line: message, labels, ts: String(ts + delta), stream: 0, extraLabels: {} };
}
function response(entries: LogEntry[], truncated = false): QueryResult {
  return { entries, truncated, resultType: 'streams', stats: { streams: 1, entries: entries.length, bytesProcessed: 0, execTimeSeconds: 0 } };
}

describe('service browser', () => {
  it('uses a stable priority and lets the user choose a different label', () => {
    const keys = ['job', 'app', 'service_name', 'component'];
    expect(serviceKey(keys)).toBe('service_name');
    expect(serviceKey(keys, 'component')).toBe('component');
    expect(serviceKey(['app', 'job'], 'missing')).toBe('app');
    expect(serviceKey(['tenant'])).toBe('');
  });
  it('quotes values and never inserts an invalid label or an empty matcher', () => {
    expect(serviceQuery('job', 'a"} |= "b\\c\n')).toBe('{job="a\\"} |= \\"b\\\\c\\n"}');
    expect(serviceQuery('not valid', 'test')).toBe('');
    expect(serviceQuery('job', '')).toBe('');
  });
});

describe('correlation IDs', () => {
  it.each([
    ['{"message":"bad","trace_id":"T-16"}', 'trace'],
    ['traceId="T-16" msg="failed"', 'trace'],
    ['[ERROR] trace_id: T-16 request aborted', 'trace'],
    ['INFO [traceId=T-16] waiting', 'trace'],
    ['{"requestId":"T-16"}', 'request'],
    ['INFO X-Request-Id: T-16', 'request'],
    ['request_id=T-16 result=ok', 'request'],
  ])('reads %s', (message, kind) => {
    expect(correlations(line(message))).toMatchObject([{ kind, value: 'T-16', labelOnly: false }]);
  });
  it('keeps trace and request actions distinct and ignores duplicate parsed labels', () => {
    const entry = line('{"traceId":"ABC","requestId":"DEF"}');
    entry.labels.traceId = 'ABC';
    expect(correlations(entry).map(item => item.value)).toEqual(['ABC', 'DEF']);
  });
  it('ignores arbitrary IDs, missing values and incomplete lines', () => {
    for (const item of ['id=abc', 'trace_id=null', 'traceId=' + 'x'.repeat(129), '{"trace_id":"a b"}', 'unrelated_traceId=1']) {
      expect(correlations(line(item))).toEqual([]);
    }
    expect(correlations({ ...line('traceId=abc'), truncated: true })).toEqual([]);
  });
});

describe('investigation selection', () => {
  const entry = line('msg=foo traceId=T-16');
  entry.labels = { cluster: 'east', namespace: 'team', env: 'prod', app: 'orders', pod: 'ord-4', detected_level: 'error', traceId: 'T-16' };
  entry.extraLabels = { metadata: ['detected_level'], parsed: ['traceId'] };
  it('selects original stream labels even if the current label browser is empty', () => {
    expect(investigationQuery({ entry }, [], '')).toBe('{app="orders", cluster="east", env="prod", namespace="team", pod="ord-4"}');
  });
  it('keeps the source scope across services but drops pod, app and derived fields', () => {
    const id = correlations(entry)[0];
    expect(investigationQuery({ entry, id }, [], '')).toBe('{cluster="east", env="prod", namespace="team"} |= "T-16"');
  });
  it('restricts a legacy response to known indexed keys and refuses an empty scope', () => {
    const legacy = { ...entry, extraLabels: undefined };
    expect(investigationQuery({ entry: legacy }, ['app'], '')).toBe('{app="orders"}');
    const id = correlations(entry)[0];
    expect(investigationQuery({ entry: legacy, id }, ['app'], '')).toBe('{app=~".+"} |= "T-16"');
    expect(investigationQuery({ entry: legacy, id }, ['pod'], '')).toBe('');
    expect(investigationQuery({ entry: legacy }, [], '')).toBe('');
  });
  it('queries the body for an ID hidden by line_format', () => {
    const formatted = { ...entry, line: 'just the message' };
    const id = correlations(formatted)[0];
    expect(investigationQuery({ entry: formatted, id }, [], '')).toContain('|= "T-16"');
  });
  it('searches label-only IDs with exact matchers instead of a text filter', () => {
    const named = line('no identifier in the message');
    named.labels.trace_id = 'abc';
    const id = correlations(named)[0];
    expect(investigationQuery({ entry: named, id }, [], '')).toBe('{env="prod"} | trace_id="abc" or traceId="abc"');
  });
});

describe('context and correlation queries', () => {
  const entry = line('trace_id=AB');
  const lookup = (target: Investigation, fetch: (form: QueryForm) => Promise<QueryResult>) =>
    investigate(target, investigationQuery(target, [], ''), 5, [], fetch);

  it('queries both sides of the nanosecond boundary and retains repeated records in order', async () => {
    const older = line('earlier', -1n);
    const later = line('later', 1n);
    const extra = line('different stream', 2n);
    extra.labels.pod = 'other';
    const fetch = vi.fn().mockResolvedValueOnce(response([older, line('first', -2n)]))
      .mockResolvedValueOnce(response([entry, line('same time'), later, later, extra]));
    const result = await lookup({ entry }, fetch);
    expect(fetch.mock.calls.map(([form]) => form)).toMatchObject([
      { direction: 'backward', end: String(ts), start: String(ts - 300_000_000_000n), limit: 50 },
      { direction: 'forward', start: String(ts), end: String(ts + 300_000_000_001n), limit: 50 },
    ]);
    expect(result.rows.map(e => e.line)).toEqual(['first', 'earlier', entry.line, 'same time', 'later', 'later']);
    expect(result.anchor).toBe(2);
    expect(result.limited).toBe(false);
  });
  it('does not equate another ID type, a substring or an unkeyed occurrence with the selected trace', async () => {
    const id = correlations(entry)[0];
    const other = line('{"traceId":"AB"}', -1n, { app: 'other', env: 'prod' });
    const result = await lookup({ entry, id }, async form => form.direction === 'backward'
      ? response([other]) : response([entry, line('request_id=AB'), line('trace_id=ABC'), line('hello AB')], true));
    expect(result.rows).toEqual([other, entry]);
    expect(result.anchor).toBe(1);
    expect(result.limited).toBe(true);
  });
  it('does not guess between multiple formatted lines with the same timestamp', async () => {
    const result = await lookup({ entry }, async form => response(form.direction === 'backward' ? [] : [line('a'), line('b')]));
    expect(result.anchor).toBe(-1);
  });
  it('retains indistinguishable duplicates without marking an arbitrary one as the origin', async () => {
    const result = await lookup({ entry }, async form => response(form.direction === 'backward' ? [] : [entry, entry]));
    expect(result.rows).toHaveLength(2);
    expect(result.anchor).toBe(-1);
  });
  it('detects a limit even without an explicit truncation flag', async () => {
    const result = await lookup({ entry }, async form => response(form.direction === 'backward' ? Array(50).fill(line('prior', -1n)) : []));
    expect(result.limited).toBe(true);
  });
  it('surfaces a failure on either side instead of presenting a partial timeline', async () => {
    await expect(lookup({ entry }, async form => {
      if (form.direction === 'forward') throw new Error('timeout');
      return response([]);
    })).rejects.toThrow('timeout');
  });
});
