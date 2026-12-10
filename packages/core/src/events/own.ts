/**
 * A record's own entry, never one inherited from Object.prototype: a command naming "toString"
 * or "constructor" must find nothing, not a function.
 */
export function own<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}
