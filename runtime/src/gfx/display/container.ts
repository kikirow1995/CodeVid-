import type { LayerName, Node2D } from '../../api';
import { PARENT, type ContainerLike, type InternalNode } from './node';

const byZ = (a: Node2D, b: Node2D): number => (a.z || 0) - (b.z || 0);

/**
 * Ordered child list of a layer or group. Safe against mutation while iterating: removals
 * during a pass only unlink (entries are skipped and compacted after the pass), additions are
 * appended and picked up next frame. Sorting is stable by z and only happens when the order
 * actually changed (cheap O(n) check per frame).
 */
export class Container implements ContainerLike {
  readonly list: Node2D[] = [];
  private iterating = 0;
  private dirty = false;
  private dupes = false;

  constructor(
    readonly owner: Node2D | null,
    readonly layer: LayerName | null,
  ) {}

  add(node: Node2D): void {
    const n = node as InternalNode;
    const prev = n[PARENT];
    if (prev === this) {
      // re-adding moves the node to the top of its siblings
      this.unlink(n);
    } else if (prev) prev.removeChild(node);
    if (this.iterating && this.dirty) this.dupes = true;
    n[PARENT] = this;
    this.list.push(node);
  }

  private unlink(n: InternalNode): void {
    n[PARENT] = null;
    if (this.iterating) {
      this.dirty = true;
      return;
    }
    const i = this.list.lastIndexOf(n);
    if (i >= 0) this.list.splice(i, 1);
  }

  removeChild(node: Node2D): boolean {
    const n = node as InternalNode;
    if (n[PARENT] !== this) return false;
    this.unlink(n);
    return true;
  }

  /** Start a pass; returns the number of entries to visit (later additions wait a frame). */
  begin(): number {
    this.iterating++;
    return this.list.length;
  }

  /** Entry i if it is still a live child of this container, else null (marks for compaction). */
  at(i: number): Node2D | null {
    const node = this.list[i] as InternalNode | undefined;
    if (!node || node[PARENT] !== this || node.destroyed) {
      this.dirty = true;
      return null;
    }
    return node;
  }

  end(): void {
    this.iterating--;
    if (this.iterating <= 0) {
      this.iterating = 0;
      if (this.dirty || this.dupes) this.compact();
    }
  }

  /** Drop unlinked/destroyed entries (and duplicates created by re-adds during a pass). */
  compact(): void {
    if (this.iterating) return;
    const list = this.list;
    if (this.dupes) {
      const seen = new Set<Node2D>();
      const keep: Node2D[] = [];
      for (let i = list.length - 1; i >= 0; i--) {
        const n = list[i] as InternalNode;
        if (seen.has(n)) continue;
        seen.add(n);
        if (n[PARENT] === this && !n.destroyed) keep.push(n);
        else if (n.destroyed && n[PARENT] === this) n[PARENT] = null;
      }
      keep.reverse();
      list.length = 0;
      for (const n of keep) list.push(n);
    } else {
      let w = 0;
      for (let i = 0; i < list.length; i++) {
        const n = list[i] as InternalNode;
        if (n[PARENT] === this && !n.destroyed) list[w++] = n;
        else if (n.destroyed && n[PARENT] === this) n[PARENT] = null;
      }
      list.length = w;
    }
    this.dirty = false;
    this.dupes = false;
  }

  /** Stable z-sort, only when out of order. */
  sort(): void {
    if (this.iterating) return;
    const list = this.list;
    for (let i = 1; i < list.length; i++) {
      if ((list[i].z || 0) < (list[i - 1].z || 0)) {
        list.sort(byZ);
        return;
      }
    }
  }

  /** Live children (compacted when possible). */
  children(): Node2D[] {
    if (this.dirty && !this.iterating) this.compact();
    return this.list;
  }

  /** Is `node` this container's owner or one of its ancestors? (cycle guard) */
  hasAncestor(node: Node2D): boolean {
    let o: Node2D | null = this.owner;
    let guard = 0;
    while (o && guard++ < 1000) {
      if (o === node) return true;
      const p = (o as InternalNode)[PARENT];
      o = p ? p.owner : null;
    }
    return false;
  }
}
