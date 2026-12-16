import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

describe('依赖边界', () => {
  it('core 内 import electron 必须报错', async () => {
    const eslint = new ESLint({ cwd: process.cwd() })
    const [result] = await eslint.lintText(`import { app } from 'electron'\nexport const x = app`, {
      filePath: 'packages/core/src/violation.ts',
    })
    expect(result.messages.some((m) => m.ruleId === 'no-restricted-imports')).toBe(true)
  })
})
