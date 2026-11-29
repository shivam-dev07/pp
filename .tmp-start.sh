#!/bin/sh
# Bring the deployed stack up: the game server on 4000, the gateway on 8080.
set -u

APP=/data/home/app
LOG=/data/home

pkill -f "dist/index.js" >/dev/null 2>&1
pkill -f "scripts/serve.mjs" >/dev/null 2>&1
sleep 1

cd "$APP/apps/server" || exit 1
NODE_ENV=production \
  PORT=4000 \
  LOG_LEVEL=info \
  JWT_SECRET=demo-prod-secret-8f3a2b1c9d4e5f6a7b8c9d0e1f2a3b4c \
  PUBLIC_WEB_URL=https://instabox-agentwa.tail7de08f.ts.net \
  CORS_ORIGINS=https://instabox-agentwa.tail7de08f.ts.net \
  nohup node dist/index.js > "$LOG/server.log" 2>&1 &

sleep 3

cd "$APP" || exit 1
PORT=8080 API_PORT=4000 nohup node scripts/serve.mjs > "$LOG/gateway.log" 2>&1 &

sleep 3

printf 'server='
curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4000/healthz
printf ' gateway='
curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/healthz
printf '\n'
