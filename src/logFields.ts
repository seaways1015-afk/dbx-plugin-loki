import type { LogEntry } from './bridge';
import { detectLevel } from './logql';

export type FieldFilter = { key: string; value: string };
export type NamedQuery = { name: string; query: string };
type Fields = Record<string, string>;

const messageKeys = ['msg', 'message', 'log', 'body'];
const cache = new WeakMap<LogEntry, ReturnType<typeof describe>>();

// Parse whole logfmt records only. A fragment such as "request failed id=42"
// is still a plain message, not a reason to discard its leading text.
function logfmt(line: string): Fields | null {
  const token = /([^\s"=]+)=("(?:[^"\\]|\\.)*"|[^\s"]*)(?=\s|$)\s*/y;
  const fields: Fields = Object.create(null);
  while (token.lastIndex < line.length) {
    const pair = token.exec(line);
    if (!pair) return null;
    const [, key, raw] = pair;
    if (Object.hasOwn(fields, key)) return null;
    fields[key] = raw.startsWith('"') ? JSON.parse(raw) : raw;
  }
  return fields;
}

function parse(line: string) {
  const text = line.trim();
  if (!text) return null;
  try {
    if (text.startsWith('{') || text.startsWith('[')) {
      const json = JSON.parse(text, (_, value) => {
        // Never silently round long request IDs in a displayed or copied field.
        if (Number.isInteger(value) && !Number.isSafeInteger(value)) throw new RangeError();
        return value;
      });
      const fields: Fields = Object.create(null);
      if (!Array.isArray(json)) {
        for (const [key, value] of Object.entries(json)) {
          fields[key] = typeof value === 'string' ? value : JSON.stringify(value);
        }
      }
      return { fields, json };
    }
    if (text.includes('=')) {
      const fields = logfmt(text);
      if (fields) return { fields, json: null };
    }
  } catch {
    // Truncated lines and malformed records must remain readable.
  }
  return null;
}

function describe(entry: LogEntry) {
  const data = entry.truncated ? null : parse(entry.line);
  const message = data && messageKeys.map(key => data.fields[key]).find(value => value?.trim());
  return { data, message: message || entry.line, level: detectLevel(entry.labels, entry.line) };
}

// Reused entries retain their parsed fields across tail polls. Dropped buffer
// entries can be collected together with their cache entries.
export function describeLog(entry: LogEntry) {
  const cached = cache.get(entry);
  if (cached) return cached;
  const info = describe(entry);
  cache.set(entry, info);
  return info;
}

export function filterLogs(entries: LogEntry[], filter: FieldFilter | null) {
  if (!filter) return entries;
  return entries.filter(entry => describeLog(entry).data?.fields[filter.key] === filter.value);
}

export function savedQueries(input: unknown): NamedQuery[] {
  if (!Array.isArray(input)) return [];
  return input.filter(item => typeof item?.name === 'string' && item.name.trim() &&
    typeof item.query === 'string' && item.query.trim());
}
