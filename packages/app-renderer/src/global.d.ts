import type { CotermApi } from '../../app-main/src/ipc/contract.js'

declare global {
  interface Window {
    coterm?: CotermApi
  }
}

declare module '*.css' {
  const content: string
  export default content
}

export {}
