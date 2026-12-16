export interface TerminalActions {
  copy: () => void
  paste: () => void
  focus: () => void
  openFind?: () => void
  clearScreen?: () => void
}

const registry = new Map<string, TerminalActions>()

/** 注册某窗格终端的复制/粘贴动作（供应用菜单的编辑项调用）。返回注销函数。 */
export function registerTerminal(id: string, actions: TerminalActions): () => void {
  registry.set(id, actions)
  return () => {
    if (registry.get(id) === actions) registry.delete(id)
  }
}

export function terminalActions(id: string): TerminalActions | undefined {
  return registry.get(id)
}
