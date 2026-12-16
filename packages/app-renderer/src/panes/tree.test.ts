import { describe, expect, it } from 'vitest'
import { closeLeaf, fromJSON, leaves, setRatio, splitLeaf, splitLeafWithNew, splitLeafWithNewAt, toJSON, type PaneNode } from './tree.js'

const leaf = (id: string): PaneNode => ({ type: 'leaf', id })

describe('pane tree', () => {
  it('左右切分后有两个叶子', () => {
    const t = splitLeaf(leaf('a'), 'a', 'row')
    expect(leaves(t)).toHaveLength(2)
  })
  it('splitLeafWithNew 返回新 pane 的 id 且树里包含它', () => {
    const { tree, newId } = splitLeafWithNew(leaf('a'), 'a', 'col')
    expect(leaves(tree)).toHaveLength(2)
    expect(leaves(tree).map((l) => l.id)).toContain(newId)
  })
  it('嵌套切分（先左右再上下）保留原会话归属', () => {
    let t = splitLeaf(leaf('a'), 'a', 'row')
    const right = leaves(t)[1]?.id as string
    t = splitLeaf(t, right, 'col')
    expect(leaves(t)).toHaveLength(3)
  })
  it('关闭最后一个叶子返回 null', () => {
    expect(closeLeaf(leaf('a'), 'a')).toBeNull()
  })
  it('关闭一个叶子后父 split 被提升', () => {
    let t = splitLeaf(leaf('a'), 'a', 'col')
    const ids = leaves(t).map((l) => l.id)
    t = closeLeaf(t, ids[1] as string) as PaneNode
    expect(leaves(t).map((l) => l.id)).toEqual([ids[0]])
  })
  it('序列化可往返', () => {
    const t = splitLeaf(leaf('a'), 'a', 'row')
    expect(leaves(fromJSON(toJSON(t)))).toEqual(leaves(t))
  })
  it('splitLeaf 对不存在的叶子原样返回', () => {
    const t = leaf('a')
    expect(leaves(splitLeaf(t, 'zzz', 'row'))).toHaveLength(1)
  })
  it('setRatio 夹紧到合理区间', () => {
    const t = splitLeaf(leaf('a'), 'a', 'row')
    const updated = setRatio(t, [], 2)
    expect(updated.type === 'split' ? updated.ratio : -1).toBeLessThanOrEqual(0.9)
  })
  it('sessionId 跟随叶子迁移', () => {
    let t: PaneNode = { type: 'leaf', id: 'a', sessionId: 's1' }
    t = splitLeaf(t, 'a', 'col')
    expect(leaves(t).some((l) => l.sessionId === 's1')).toBe(true)
  })
  it('splitLeafWithNewAt 支持前/后插入（拖拽分屏方位）', () => {
    const before = splitLeafWithNewAt(leaf('a'), 'a', 'row', 'before')
    expect(before.tree.type).toBe('split')
    if (before.tree.type === 'split') {
      expect(before.tree.dir).toBe('row')
      expect(before.tree.a.type === 'leaf' ? before.tree.a.id : '').toBe(before.newId)
      expect(before.tree.b.type === 'leaf' ? before.tree.b.id : '').toBe('a')
    }
    const after = splitLeafWithNewAt(leaf('a'), 'a', 'col', 'after')
    expect(after.tree.type).toBe('split')
    if (after.tree.type === 'split') {
      expect(after.tree.dir).toBe('col')
      expect(after.tree.a.type === 'leaf' ? after.tree.a.id : '').toBe('a')
      expect(after.tree.b.type === 'leaf' ? after.tree.b.id : '').toBe(after.newId)
    }
  })
})
