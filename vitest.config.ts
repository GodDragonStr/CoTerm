import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // e2e 由 Playwright 驱动，不能被 vitest 收集（否则 Playwright 的 test() 会在错误上下文被调用）
    exclude: ['**/node_modules/**', '**/dist/**', 'out/**', 'e2e/**'],
  },
})
