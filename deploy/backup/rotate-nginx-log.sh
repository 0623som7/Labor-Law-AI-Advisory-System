#!/bin/sh
# 先改名、再让 nginx 重开新文件，顺序不能反：先 USR1 再 mv，nginx 会继续写旧 inode。
set -eu
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT/deploy/logs"
[ -f access.log ] && mv access.log "access-$(date +%Y%m%d).log" || true
docker kill -s USR1 deploy-nginx-1
find . -maxdepth 1 -name 'access-*.log' -mtime +7 -delete
