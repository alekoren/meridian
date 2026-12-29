/** Three-layer flow: device -> group or rule -> exit. Pure data and geometry, no React. */
export type Layer = 0 | 1 | 2;
export interface FlowItem { path: [string, string, string]; v: number }
export interface FlowNode { id: string; layer: Layer; key: string; value: number; other: boolean; /** how many names are folded into "other" */ folded: number }
export interface Flow { layers: [FlowNode[], FlowNode[], FlowNode[]]; paths: { ids: [string, string, string]; v: number }[]; total: number }
const OTHER = '\u0001other';
/** The layer is part of the id: DIRECT is both a group and an exit and must not become one node. */
export const nodeId = (layer: Layer, key: string) => `${layer}:${key}`;

export function buildFlow(items: Iterable<FlowItem>, top: number): Flow {
  const sums = [new Map<string, number>(), new Map<string, number>(), new Map<string, number>()] as const; const list: FlowItem[] = []; let total = 0;
  for (const it of items) { if (!(it.v > 0)) continue; list.push(it); total += it.v; it.path.forEach((k, l) => sums[l]!.set(k, (sums[l]!.get(k) ?? 0) + it.v)); }
  const layers = sums.map((m, l) => {
    const layer = l as Layer; const s = [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    // folding a single name would hide it and save nothing
    const keep = s.length <= top + 1 ? s : s.slice(0, top); const rest = s.slice(keep.length);
    const nodes: FlowNode[] = keep.map(([key, value]) => ({ id: nodeId(layer, key), layer, key, value, other: false, folded: 0 }));
    if (rest.length) nodes.push({ id: nodeId(layer, OTHER), layer, key: OTHER, value: rest.reduce((a, [, v]) => a + v, 0), other: true, folded: rest.length });
    return nodes;
  }) as Flow['layers'];
  const known = layers.map((n) => new Set(n.map((x) => x.key))); const paths = new Map<string, Flow['paths'][number]>();
  for (const it of list) {
    const ids = it.path.map((k, l) => nodeId(l as Layer, known[l]!.has(k) ? k : OTHER)) as [string, string, string]; const k = ids.join('\u0000');
    const p = paths.get(k); if (p) p.v += it.v; else paths.set(k, { ids, v: it.v });
  }
  return { layers, paths: [...paths.values()], total };
}

/** One selected node per layer at most. */
export type Selection = Partial<Record<Layer, string>>;
export const matches = (ids: readonly string[], s: Selection) => (s[0] == null || ids[0] === s[0]) && (s[1] == null || ids[1] === s[1]) && (s[2] == null || ids[2] === s[2]);
export const isEmpty = (s: Selection) => s[0] == null && s[1] == null && s[2] == null;
/** Adds a node to the path, removes it if already chosen, or starts over when the two never meet. */
export function toggle(flow: Flow, s: Selection, n: Pick<FlowNode, 'id' | 'layer'>): Selection {
  if (s[n.layer] === n.id) { const { [n.layer]: _, ...rest } = s; return rest; }
  const next = { ...s, [n.layer]: n.id }; return flow.paths.some((p) => matches(p.ids, next)) ? next : { [n.layer]: n.id };
}
export function selected(flow: Flow, s: Selection) {
  const nodes = new Map<string, number>(); const links = new Map<string, number>(); let total = 0;
  for (const p of flow.paths) { if (!matches(p.ids, s)) continue; total += p.v; for (const id of p.ids) nodes.set(id, (nodes.get(id) ?? 0) + p.v); for (const l of [0, 1] as const) { const k = linkId(p.ids[l], p.ids[l + 1]!); links.set(k, (links.get(k) ?? 0) + p.v); } }
  return { nodes, links, total };
}
const linkId = (a: string, b: string) => `${a}\u0000${b}`;

export interface Placed { node: FlowNode; /** slot along the axis, big enough for a label */ slot: number; slotSize: number; at: number; size: number }
export interface Link { id: string; a: Placed; b: Placed; layer: 0 | 1; v: number; /** offsets along the axis at both ends */ a0: number; b0: number; size: number }
/** Places nodes along an axis of `length`. One scale for all layers, so thickness can be compared anywhere. */
export function layout(flow: Flow, length: number, gap: number, minSlot: number): { layers: Placed[][]; links: Link[]; scale: number } {
  const need = (k: number) => Math.max(...flow.layers.map((l) => l.reduce((a, n) => a + Math.max(minSlot, n.value * k), 0) + gap * Math.max(0, l.length - 1)));
  let lo = 0; let hi = flow.total > 0 ? length / flow.total : 0;
  for (let i = 0; i < 40; i++) { const k = (lo + hi) / 2; if (need(k) > length) hi = k; else lo = k; }
  const layers = flow.layers.map((l) => {
    const used = l.reduce((a, n) => a + Math.max(minSlot, n.value * lo), 0); const g = l.length > 1 ? Math.min(gap * 3, (length - used) / (l.length - 1)) : 0;
    let y = Math.max(0, (length - used - g * (l.length - 1)) / 2);
    return l.map((node) => { const size = node.value * lo; const slotSize = Math.max(minSlot, size); const p: Placed = { node, slot: y, slotSize, at: y + (slotSize - size) / 2, size }; y += slotSize + g; return p; });
  });
  const by = new Map(layers.flat().map((p) => [p.node.id, p])); const order = new Map([...by.keys()].map((id, i) => [id, i])); const sums = new Map<string, Link>();
  for (const p of flow.paths) for (const l of [0, 1] as const) { const a = by.get(p.ids[l])!; const b = by.get(p.ids[l + 1]!)!; const id = linkId(a.node.id, b.node.id); const x = sums.get(id); if (x) x.v += p.v; else sums.set(id, { id, a, b, layer: l, v: p.v, a0: 0, b0: 0, size: 0 }); }
  const links = [...sums.values()].sort((x, y) => order.get(x.a.node.id)! - order.get(y.a.node.id)! || order.get(x.b.node.id)! - order.get(y.b.node.id)!);
  const outAt = new Map<string, number>(); const inAt = new Map<string, number>();
  for (const k of links) { k.size = k.v * lo; const o = outAt.get(k.a.node.id) ?? k.a.at; k.a0 = o; outAt.set(k.a.node.id, o + k.size); const i = inAt.get(k.b.node.id) ?? k.b.at; k.b0 = i; inAt.set(k.b.node.id, i + k.size); }
  return { layers, links, scale: lo };
}
/** Ribbon between two edges. `vertical` = layers stacked top to bottom (phone). */
export function ribbon(k: Link, from: number, to: number, size: number, vertical: boolean) {
  const m = (from + to) / 2; const w = Math.max(1, size); const a = k.a0; const b = k.b0;
  const p = (main: number, cross: number) => (vertical ? `${main.toFixed(1)},${cross.toFixed(1)}` : `${cross.toFixed(1)},${main.toFixed(1)}`);
  return `M${p(a, from)}C${p(a, m)} ${p(b, m)} ${p(b, to)}L${p(b + w, to)}C${p(b + w, m)} ${p(a + w, m)} ${p(a + w, from)}Z`;
}
