import { expect, test } from 'vitest'
import { classifyProbe } from './probe-electron.mjs'

test('glibc 版本不足被归类', () => {
  expect(classifyProbe('error while loading shared libraries: GLIBC_2.30 not found', 127)).toBe('glibc')
})
test('缺依赖库被归类', () => {
  expect(classifyProbe('error while loading shared libraries: libnss3.so', 127)).toBe('lib')
})
test('正常退出为 ok', () => {
  expect(classifyProbe('', 0)).toBe('ok')
})
test('超时被归类', () => {
  expect(classifyProbe('', null)).toBe('timeout')
})
test('只读 home 导致的缓存目录失败单独归类', () => {
  expect(classifyProbe("Error: EROFS: read-only file system, mkdir '/home/u/.cache/electron'", 1)).toBe('cache')
})
test('无沙箱/渲染报错也归类为渲染失败', () => {
  expect(classifyProbe('Failed to create a GPU process', 1)).toBe('render')
})
