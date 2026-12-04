#!/usr/bin/env bash
# 每日全库备份。app 的 DSN 用 laborlaw 库，用户/会话/审查/法条都在同一个 schema 里。
set -euo pipefail
umask 077

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"   # /opt/laborlaw
ENV_FILE="$ROOT/.env"
DIR="$ROOT/backup"
KEEP_DAYS=7

[ -f "$ENV_FILE" ] || { echo "找不到 $ENV_FILE" >&2; exit 1; }

# 取最后一个 MYSQL_ROOT_PASSWORD=，兼容引号与 CRLF
PWD_M="$(grep -E '^MYSQL_ROOT_PASSWORD=' "$ENV_FILE" | tail -1 \
  | cut -d= -f2- | tr -d '\r' | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//")"
[ -n "$PWD_M" ] || { echo ".env 里没有 MYSQL_ROOT_PASSWORD" >&2; exit 1; }

mkdir -p "$DIR"
OUT="$DIR/laborlaw-$(date +%Y%m%d-%H%M).sql.gz"
PART="$OUT.part"

# 先写 .part：失败时不会留下半截文件被误当成"今天的备份"
# 密码走环境变量，不走 -p"..."，避免出现在 ps 里
docker exec -e MYSQL_PWD="$PWD_M" deploy-mysql-1 \
  mysqldump -uroot --single-transaction --quick --routines --triggers \
            --set-gtid-purged=OFF --default-character-set=utf8mb4 laborlaw \
  | gzip > "$PART"

if ! gzip -t "$PART"; then
  echo "gzip -t 失败，删掉坏文件：$PART" >&2
  rm -f "$PART"
  exit 1
fi

mv "$PART" "$OUT"
chmod 600 "$OUT"
SIZE="$(stat -c%s "$OUT")"
# 小于 100KB 基本等于空库，报警但保留现场
if [ "$SIZE" -lt 102400 ]; then
  echo "警告：备份只有 $SIZE 字节，检查 mysqldump 是否报错" >&2
fi

find "$DIR" -maxdepth 1 -name 'laborlaw-*.sql.gz' -mtime +"$KEEP_DAYS" -delete
echo "OK $OUT $SIZE bytes"
