# 安全策略

## 支持的版本

当前仅维护 `main` 分支上的最新代码。

## 报告漏洞

请**不要**通过公开 Issue 报告安全问题。请使用 GitHub 仓库的私密漏洞报告功能：

<https://github.com/GodDragonStr/CoTerm/security/advisories/new>

报告中请尽量包含：

- 问题描述与影响范围；
- 复现步骤或 PoC（请勿附带真实生产密码、Token 或内网地址）；
- 受影响的版本/提交与运行环境。

我们会尽快确认并跟进修复，修复发布后再公开细节。

## 设计中的安全边界

- MCP 服务仅绑定 `127.0.0.1`，使用随机 Bearer Token，发现文件权限为 `0600`。
- 危险命令由策略拦截并需要人工审批，Agent 无法绕过。
- 仅当用户勾选“记住密码”时密码才会落盘，并使用 Electron `safeStorage` 加密。
