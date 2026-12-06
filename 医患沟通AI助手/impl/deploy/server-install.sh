#!/bin/sh
# medcomm-app 安装脚本（在测试服务器上执行，ASCII only）。
# 用法：PORT=8090 sh server-install.sh <base> <version> <tarball>
set -eu

BASE=${1:?base dir required}
VERSION=${2:?version required}
TARBALL=${3:?tarball required}
PORT=${PORT:-8090}
DIR="$BASE/releases/$VERSION"

mkdir -p "$BASE/downloads" "$BASE/releases" "$DIR"
tar -xzf "$BASE/downloads/$TARBALL" -C "$DIR"
chmod +x "$DIR/run.sh"

if [ -L "$BASE/current" ] || [ -d "$BASE/current" ]; then
  sh "$BASE/current/run.sh" stop || true
fi
ln -sfn "$DIR" "$BASE/current"

PORT="$PORT" sh "$BASE/current/run.sh" start

echo "--- health ---"
curl -fsS "http://127.0.0.1:$PORT/api/health" || true
echo
echo "--- ui ---"
curl -fsS -o /dev/null -w "index.html HTTP %{http_code}\n" "http://127.0.0.1:$PORT/" || true
echo "--- release ---"
ls -lh "$DIR"
