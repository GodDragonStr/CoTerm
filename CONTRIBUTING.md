# 参与贡献

感谢关注 CoTerm！欢迎提交 Issue 和 Pull Request。

## 开发环境

- Node.js ≥ 20、npm
- Linux x86_64（运行 Electron 需要 X11；E2E 测试需要 `DISPLAY`）

```bash
git clone https://github.com/GodDragonStr/CoTerm.git
cd CoTerm
npm install
```

## 提交前自检

```bash
npm test
npm run lint
```

修改终端渲染或主进程集成时，建议补充对应单测；涉及完整链路时补充 `e2e/` 用例（需要图形环境与已构建的 `out/app/main.cjs`）。

## 代码约定

- TypeScript 严格模式；`packages/core` 不依赖 Electron，保持可独立测试。
- 提交信息使用 Conventional Commits 风格（如 `feat:`、`fix:`、`docs:`、`test:`、`chore:`）。
- 不要提交 `node_modules/`、`out/`、`.cache/`、抓包文件或任何真实凭据、Token、内网地址。
- 新增协议/设备档案时请使用合成数据或已脱敏的夹具，并补充测试。

## 报告问题

- 功能缺陷与使用问题：请使用 GitHub Issues，附上复现步骤、系统与 Node 版本、相关日志（注意去除敏感信息）。
- 安全问题：请勿公开提交 Issue，按 [SECURITY.md](SECURITY.md) 私下报告。
