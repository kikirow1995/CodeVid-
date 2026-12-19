/** Safe, bounded stringification of console arguments (cycles, DOM nodes, errors, huge objects). */

const MAX_DEPTH = 3;
const MAX_KEYS = 30;
const MAX_ITEMS = 30;

function describeNode(n: Node): string {
  if (n.nodeType === 1) {
    const el = n as Element;
    const id = el.id ? `#${el.id}` : '';
    const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : '';
    return `<${el.tagName.toLowerCase()}${id}${cls}>`;
  }
  if (n.nodeType === 3) return `#text "${(n.textContent || '').slice(0, 40)}"`;
  return `[${n.nodeName}]`;
}

export function errorText(e: Error): string {
  const head = `${e.name || 'Error'}: ${e.message}`;
  const stack = typeof e.stack === 'string' ? e.stack : '';
  if (!stack) return head;
  // V8 stacks start with the head already; JSC/Gecko stacks are frames only.
  return stack.startsWith(head) || stack.startsWith(e.name) ? stack : `${head}\n${stack}`;
}

function fmt(v: unknown, depth: number, seen: Set<object>): string {
  switch (typeof v) {
    case 'string':
      return depth === 0 ? v : JSON.stringify(v);
    case 'number':
    case 'boolean':
    case 'undefined':
      return String(v);
    case 'bigint':
      return `${v}n`;
    case 'symbol':
      return v.toString();
    case 'function':
      return `ƒ ${(v as { name?: string }).name || 'anonymous'}()`;
  }
  if (v === null) return 'null';
  const o = v as object;
  if (o instanceof Error) return depth === 0 ? errorText(o) : `${o.name}: ${o.message}`;
  if (typeof Node !== 'undefined' && o instanceof Node) return describeNode(o);
  if (seen.has(o)) return '[Circular]';
  if (depth >= MAX_DEPTH) return Array.isArray(o) ? `[Array(${o.length})]` : '{…}';
  seen.add(o);
  try {
    if (Array.isArray(o)) {
      const items = o.slice(0, MAX_ITEMS).map((x) => fmt(x, depth + 1, seen));
      if (o.length > MAX_ITEMS) items.push(`… ${o.length - MAX_ITEMS} more`);
      return `[${items.join(', ')}]`;
    }
    if (ArrayBuffer.isView(o)) return `${o.constructor.name}(${(o as unknown as { length?: number }).length ?? '?'})`;
    if (o instanceof Map) return `Map(${o.size})`;
    if (o instanceof Set) return `Set(${o.size})`;
    if (o instanceof Date) return isNaN(o.getTime()) ? 'Invalid Date' : o.toISOString();
    const keys = Object.keys(o);
    const parts: string[] = [];
    for (const k of keys.slice(0, MAX_KEYS)) {
      let val: unknown;
      try {
        val = (o as Record<string, unknown>)[k];
      } catch {
        val = '[getter threw]';
      }
      parts.push(`${k}: ${fmt(val, depth + 1, seen)}`);
    }
    if (keys.length > MAX_KEYS) parts.push(`… ${keys.length - MAX_KEYS} more`);
    const ctor = (o as { constructor?: { name?: string } }).constructor?.name;
    const prefix = ctor && ctor !== 'Object' ? `${ctor} ` : '';
    return `${prefix}{${parts.join(', ')}}`;
  } catch {
    return '[object]';
  } finally {
    seen.delete(o);
  }
}

/** Join console arguments like the console does; bounded to `max` characters. */
export function stringifyArgs(args: readonly unknown[], max = 2000): string {
  let out = '';
  for (let i = 0; i < args.length; i++) {
    let part: string;
    try {
      part = fmt(args[i], 0, new Set());
    } catch {
      part = '[unprintable]';
    }
    out += (i ? ' ' : '') + part;
    if (out.length > max) break;
  }
  return out.length > max ? out.slice(0, max - 1) + '…' : out;
}
