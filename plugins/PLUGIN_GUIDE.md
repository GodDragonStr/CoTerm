# CoTerm 插件开发规则

CoTerm 插件是**独立子进程**，通过 **JSON-RPC（一行一个 JSON）** 与宿主通信；插件崩溃不会影响终端主进程。

## 目录结构

```
my-plugin/
  plugin.json      # 清单（必需）
  index.mjs        # 入口（示例）
  rules.json       # 可选：高亮规则（供参考插件使用）
```

## plugin.json

```json
{
  "id": "my-plugin",
  "name": "我的插件",
  "version": "0.1.0",
  "description": "一句话说明",
  "entry": { "command": "node", "args": ["index.mjs"] },
  "capabilities": ["terminal.highlight"],
  "activation": "onSession",
  "limits": { "maxCallMs": 5000, "maxMemoryMb": 128 }
}
```

- `id` 全局唯一；`entry.command` 为 `node` 时宿主会自动替换为 Electron 自带的 Node，`args` 中的相对文件会按插件目录解析。
- `capabilities` 目前支持 `terminal.highlight`（高亮）；后续可扩展。
- 内置插件（随应用分发）只读，可禁用但不能卸载；用户插件安装在 `~/.coterm/plugins/<id>`。

## 协议

- 宿主 → 插件：`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{...}}`
- 插件 → 宿主：`{"jsonrpc":"2.0","id":1,"result":{...}}`（错误用 `error:{code,message}`）
- 高亮插件在 `initialize` 返回 `{ "rules": [{ "pattern": "正则", "remark": "说明", "kind": "error" }] }`；规则由宿主本地编译执行（零往返、低延迟）。

## 参考实现（原生高亮插件）

`plugins/highlighter-rules/` 是 CoTerm 的**原生插件用例**：它只实现 `initialize` 返回正则规则，用于在终端行内标注重点（错误/告警/成功/关键字）。开发新插件可复制该目录，修改 `plugin.json` 与 `index.mjs` 即可。

## 安装

应用内：工具 → 高亮规则/插件管理 → **安装插件…** 选择插件目录；支持启用/禁用/重载；内置高亮插件可禁用。
