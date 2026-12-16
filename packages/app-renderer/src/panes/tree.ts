export type PaneNode =
  | { type: 'leaf'; id: string; sessionId?: string }
  | { type: 'split'; dir: 'row' | 'col'; ratio: number; a: PaneNode; b: PaneNode }

let leafSeq = 0

/** 新 pane 的唯一 id；不能用父 id 派生，否则同一父节点切两次会撞 id。 */
export function nextLeafId(): string {
  leafSeq += 1
  return `pane-${leafSeq}`
}

const MIN_RATIO = 0.1
const MAX_RATIO = 0.9

/** 把一个叶子换成分割节点：新的空 pane 在左/上，原 pane 保留在右/下。 */
export function splitLeaf(root: PaneNode, leafId: string, dir: 'row' | 'col'): PaneNode {
  return mapNode(root, (node) => {
    if (node.type !== 'leaf' || node.id !== leafId) return node
    return {
      type: 'split',
      dir,
      ratio: 0.5,
      a: { type: 'leaf', id: nextLeafId() },
      b: node,
    }
  })
}

/** 同 splitLeaf，但返回新 pane 的 id（供"新开一个终端"用）。 */
export function splitLeafWithNew(root: PaneNode, leafId: string, dir: 'row' | 'col'): { tree: PaneNode; newId: string } {
  return splitLeafWithNewAt(root, leafId, dir, 'before')
}

/** 在指定叶子的前/后插入新窗格（before=左/上，after=右/下）。 */
export function splitLeafWithNewAt(
  root: PaneNode,
  leafId: string,
  dir: 'row' | 'col',
  side: 'before' | 'after',
): { tree: PaneNode; newId: string } {
  const newId = nextLeafId()
  const tree = mapNode(root, (node) => {
    if (node.type !== 'leaf' || node.id !== leafId) return node
    const fresh: PaneNode = { type: 'leaf', id: newId }
    return side === 'before'
      ? { type: 'split', dir, ratio: 0.5, a: fresh, b: node }
      : { type: 'split', dir, ratio: 0.5, a: node, b: fresh }
  })
  return { tree, newId }
}

export function closeLeaf(root: PaneNode, leafId: string): PaneNode | null {
  if (root.type === 'leaf') return root.id === leafId ? null : root
  const a = closeLeaf(root.a, leafId)
  const b = closeLeaf(root.b, leafId)
  if (a === null) return b
  if (b === null) return a
  return { ...root, a, b }
}

export function leaves(root: PaneNode): Array<{ id: string; sessionId?: string }> {
  if (root.type === 'leaf') return [root.sessionId === undefined ? { id: root.id } : { id: root.id, sessionId: root.sessionId }]
  return [...leaves(root.a), ...leaves(root.b)]
}

/** 按路径（0=左/上，1=右/下）调整分割比例，夹紧在 0.1–0.9。 */
export function setRatio(root: PaneNode, path: number[], ratio: number): PaneNode {
  if (root.type === 'leaf') return root
  if (path.length === 0) {
    return { ...root, ratio: Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio)) }
  }
  const [head, ...rest] = path
  return head === 0 ? { ...root, a: setRatio(root.a, rest, ratio) } : { ...root, b: setRatio(root.b, rest, ratio) }
}

export function toJSON(root: PaneNode): string {
  return JSON.stringify(root)
}

export function fromJSON(json: string): PaneNode {
  const parsed: unknown = JSON.parse(json)
  if (!isPaneNode(parsed)) throw new Error('非法 pane tree 数据')
  return parsed
}

function isPaneNode(v: unknown): v is PaneNode {
  if (typeof v !== 'object' || v === null) return false
  const node = v as Record<string, unknown>
  if (node['type'] === 'leaf') return typeof node['id'] === 'string'
  if (node['type'] === 'split') {
    return (node['dir'] === 'row' || node['dir'] === 'col') && typeof node['ratio'] === 'number' && isPaneNode(node['a']) && isPaneNode(node['b'])
  }
  return false
}

function mapNode(node: PaneNode, fn: (n: PaneNode) => PaneNode): PaneNode {
  const replaced = fn(node)
  if (replaced !== node) return replaced
  if (node.type === 'leaf') return node
  return { ...node, a: mapNode(node.a, fn), b: mapNode(node.b, fn) }
}
