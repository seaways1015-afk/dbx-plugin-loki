import type { LogEntry, QueryForm, QueryResult } from './bridge';
import { describeLog } from './logFields';

export const serviceKeys = ['service_name', 'app', 'service', 'job', 'app_kubernetes_io_name', 'container'];
const scopeKeys = new Set([
  'env', 'environment', 'deployment_environment', 'deployment_environment_name', 'cluster', 'cluster_name',
  'k8s_cluster_name', 'namespace', 'k8s_namespace_name', 'region', 'tenant', 'tenant_id', 'project', 'project_id',
]);
const labelName = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export function serviceKey(labels: string[], preferred = '') {
  if (preferred && labels.includes(preferred)) return preferred;
  return serviceKeys.find(name => labels.includes(name)) ?? '';
}

export function serviceQuery(label: string, value: string) {
  return labelName.test(label) && value ? '{' + label + '=' + JSON.stringify(value) + '}' : '';
}

// New servers separate parsed fields and metadata from indexed labels. A legacy
// server may ignore the flag. Only use known label names in that case.
export function streamLabels(row: LogEntry, indexed: string[]) {
  const extra = row.extraLabels;
  return Object.entries(row.labels).filter(([name, value]) => labelName.test(name) && value &&
    (extra ? !extra.parsed?.includes(name) && !extra.metadata?.includes(name) : indexed.includes(name)));
}

function selector(labels: [string, string][]) {
  if (!labels.length) return '';
  return '{' + labels.map(([key, value]) => key + '=' + JSON.stringify(value)).sort().join(', ') + '}';
}

export type Correlation = { kind: 'trace' | 'request'; key: string; value: string; labelOnly: boolean };
const idKey = /^(?:x[-_])?(trace|request)[._-]?id$/i;
const idValue = /^[a-zA-Z0-9][a-zA-Z0-9_:.+/-]{0,127}$/;

// Keep request and trace IDs distinct even if the same value occurs in both.
export function correlations(row: LogEntry) {
  const ids: Correlation[] = [];
  function add(key: string, value: string, labelOnly = false) {
    const kind = idKey.exec(key)?.[1].toLowerCase();
    if ((kind !== 'trace' && kind !== 'request') || !idValue.test(value) || /^(null|undefined)$/i.test(value)) return;
    if (labelOnly && !labelName.test(key)) return;
    if (!ids.some(id => id.kind === kind)) ids.push({ kind, key, value, labelOnly });
  }
  const fields = describeLog(row).data?.fields;
  if (fields) {
    for (const [key, value] of Object.entries(fields)) add(key, value);
  } else if (!row.truncated) {
    const pattern = /(?:^|[\s,;{[(])["']?((?:x[-_])?(?:trace|request)[._-]?id)["']?\s*[:=]\s*["']?([^\s"'\\,;}\])]+)/gi;
    for (const match of row.line.matchAll(pattern)) add(match[1], match[2]);
  }
  // line_format can hide an ID parsed from the body. Search the original
  // lines for that ID, even if the formatted line no longer contains it.
  for (const [key, value] of Object.entries(row.labels)) add(key, value, !row.extraLabels?.parsed?.includes(key));
  return ids;
}

export type Investigation = { entry: LogEntry; id?: Correlation };

export function investigationQuery({ entry, id }: Investigation, indexed: string[], preferred: string) {
  const labels = streamLabels(entry, indexed);
  if (!id) return selector(labels);

  // Remove service, pod and severity filters. Never search a different connection
  // or tenant. If there are no shared scope labels, require a service label.
  const scope = labels.filter(([key]) => scopeKeys.has(key));
  const key = serviceKey(labels.map(([name]) => name), preferred);
  const base = selector(scope) || (key ? '{' + key + '=~".+"}' : '');
  if (!base) return '';
  const value = JSON.stringify(id.value);
  if (!id.labelOnly) return base + ' |= ' + value;
  if (!labelName.test(id.key) || !idKey.test(id.key)) return '';
  const aliases = new Set([id.key, id.kind + '_id', id.kind + 'Id']);
  return base + ' | ' + [...aliases].map(name => name + '=' + value).join(' or ');
}

type FetchRange = (form: QueryForm) => Promise<QueryResult>;
export type InvestigationResult = { rows: LogEntry[]; anchor: number; limited: boolean };

// Loki includes start and excludes end. Partition at the exact nanosecond so
// that a busy service cannot use up the entire budget on one side of the row.
export async function investigate(target: Investigation, query: string, minutes: number, indexed: string[], fetch: FetchRange): Promise<InvestigationResult> {
  const { entry, id } = target;
  const at = BigInt(entry.ts);
  const radius = BigInt(minutes) * 60_000_000_000n;
  const limit = id ? 150 : 50;
  const start = at > radius ? at - radius : 1n;
  const end = at + radius + 1n;
  const range = (direction: 'forward' | 'backward', from: bigint, to: bigint) =>
    fetch({ query, direction, start: String(from), end: String(to), limit });
  const [before, after] = await Promise.all([
    start < at ? range('backward', start, at) : undefined,
    range('forward', at, end),
  ]);
  const limited = [before, after].some(r => r?.truncated || (r?.entries?.length ?? 0) >= limit);
  const collected = [...(before?.entries ?? [])].reverse().concat(after.entries ?? []);
  const stream = selector(streamLabels(entry, indexed));
  const rows = collected.filter(row => id
    ? correlations(row).some(other => other.kind === id.kind && other.value === id.value)
    : selector(streamLabels(row, indexed)) === stream);
  // A line_format stage may have changed the displayed message. Only fall
  // back to the timestamp when it uniquely identifies a row in this stream.
  const candidates: number[] = [];
  rows.forEach((row, i) => {
    if (row.ts === entry.ts && selector(streamLabels(row, indexed)) === stream) candidates.push(i);
  });
  const exact = candidates.filter(i => rows[i].line === entry.line);
  const anchor = exact.length === 1 ? exact[0] : candidates.length === 1 ? candidates[0] : -1;
  return { rows, anchor, limited };
}
