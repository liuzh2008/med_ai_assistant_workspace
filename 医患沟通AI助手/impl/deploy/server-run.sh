#!/bin/sh
# medcomm-app 生命周期脚本（ASCII only：中文在服务器 locale 下容易出问题）。
# 用法：./run.sh start|stop|restart|status|health
set -eu

APP_HOME=${APP_HOME:-$(cd "$(dirname "$0")" && pwd)}
PORT=${PORT:-8090}
JAR="$APP_HOME/medcomm-app.jar"
CONTENT="$APP_HOME/content"
PID_FILE="$APP_HOME/app.pid"
LOG_DIR="$APP_HOME/logs"
HEALTH_URL="http://127.0.0.1:$PORT/api/health"

mkdir -p "$LOG_DIR"
export MEDCOMM_CONTENT_DIR="$CONTENT"

health() {
  curl -fsS --max-time 3 "$HEALTH_URL" >/dev/null 2>&1
}

running_pid() {
  if [ -f "$PID_FILE" ]; then
    pid=$(cat "$PID_FILE" 2>/dev/null || true)
    if [ -n "${pid:-}" ] && kill -0 "$pid" 2>/dev/null; then
      echo "$pid"
      return 0
    fi
  fi
  return 1
}

start() {
  if pid=$(running_pid); then
    echo "already running pid=$pid"
    return 0
  fi
  if [ ! -f "$JAR" ]; then
    echo "missing jar: $JAR" >&2
    return 1
  fi
  # LLM key: prefer explicit env; otherwise borrow from the running MedAI main container.
  # Never echo the key, never write it to disk.
  if [ -z "${DEEPSEEK_API_KEY:-}" ] && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx med-ai-main-server; then
    DEEPSEEK_API_KEY=$(docker exec med-ai-main-server printenv DEEPSEEK_API_KEY 2>/dev/null | tr -d '\n' || true)
    export DEEPSEEK_API_KEY
  fi
  nohup java -Xms256m -Xmx512m -jar "$JAR" --server.port="$PORT" >> "$LOG_DIR/app.log" 2>&1 &
  echo $! > "$PID_FILE"
  i=0
  while [ $i -lt 45 ]; do
    if health; then
      echo "started pid=$(cat "$PID_FILE") port=$PORT"
      return 0
    fi
    sleep 1
    i=$((i + 1))
  done
  echo "not healthy after 45s; last log lines:" >&2
  tail -40 "$LOG_DIR/app.log" >&2 || true
  return 1
}

stop() {
  if pid=$(running_pid); then
    kill "$pid" 2>/dev/null || true
    i=0
    while [ $i -lt 20 ] && kill -0 "$pid" 2>/dev/null; do
      sleep 1
      i=$((i + 1))
    done
    if kill -0 "$pid" 2>/dev/null; then
      kill -9 "$pid" 2>/dev/null || true
    fi
    rm -f "$PID_FILE"
    echo "stopped pid=$pid"
  else
    rm -f "$PID_FILE"
    echo "not running"
  fi
}

status() {
  if pid=$(running_pid); then
    echo "running pid=$pid port=$PORT health=$(health && echo ok || echo down)"
  else
    echo "not running"
  fi
}

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  restart) stop; start ;;
  status) status ;;
  health) health && echo "ok" || { echo "down"; exit 1; } ;;
  *) echo "usage: $0 start|stop|restart|status|health" >&2; exit 2 ;;
esac
