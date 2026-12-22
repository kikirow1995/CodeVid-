/**
 * What a copy of a project includes: the number of saves of each device that went into it (a
 * version vector), written "device:count,…" with the latest device first. Clocks differ and a
 * write can land late or twice, so this, not a time, tells whether a copy is newer than another,
 * older, or made without knowing of it.
 */
export type Lineage = string;

/** Past this many devices the oldest is forgotten: its copy is then merged as one made apart. */
const MAX_DEVICES = 24;

function parse(lineage: Lineage): Map<string, number> {
  const out = new Map<string, number>();
  for (const entry of lineage.split(',')) {
    const [device, count] = entry.split(':');
    if (device && Number(count) > 0) out.set(device, Number(count));
  }
  return out;
}

const format = (counts: Iterable<[string, number]>): Lineage => [...counts].slice(0, MAX_DEVICES).map(([device, count]) => `${device}:${count}`).join(',');

/** Does `a` include everything that `b` does? */
export function covers(a: Lineage, b: Lineage): boolean {
  const mine = parse(a);
  return [...parse(b)].every(([device, count]) => (mine.get(device) ?? 0) >= count);
}

/** What a merge of both includes. */
export function join(a: Lineage, b: Lineage): Lineage {
  const out = parse(a);
  for (const [device, count] of parse(b)) out.set(device, Math.max(count, out.get(device) ?? 0));
  return format(out);
}

/** After another save on `device`, whose own count is at least `count`. */
export function extend(lineage: Lineage, device: string, count: number): Lineage {
  const counts = parse(lineage);
  const next = Math.max(count, (counts.get(device) ?? 0) + 1);
  counts.delete(device);
  return format([[device, next], ...counts]);
}
