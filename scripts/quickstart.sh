#!/bin/sh
# 一键构建 + 打包 + 启动（本地体验用）。只读 $HOME 的环境会自动切可写目录。
set -e
cd "$(dirname "$0")/.."

# 本机 $HOME 只读时，缓存/配置必须落在仓库内，否则 Electron 启动即闪退
export HOME="${COTERM_HOME:-$PWD/.cache/home}"
export XDG_CONFIG_HOME="$PWD/.cache/xdg-config"
export XDG_CACHE_HOME="$PWD/.cache/xdg-cache"
export ELECTRON_CACHE="$PWD/.cache/electron"
mkdir -p "$HOME" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME" "$ELECTRON_CACHE"

echo "==> 构建渲染层与主进程"
node scripts/build.mjs

echo "==> 启动（关闭窗口即退出）"
exec node_modules/electron/dist/electron --no-sandbox out/app/main.cjs "$@"
