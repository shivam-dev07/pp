@echo off
cd /d C:\Users\91902\Desktop\PP
set NODE_ENV=development
set LOG_LEVEL=warn

set PORT=4000
set PUBLIC_WEB_URL=http://127.0.0.1:8080
start "" /b node apps/server/dist/index.js > srv.log 2> srv.err.log

timeout /t 3 /nobreak > nul

set PORT=8080
set API_PORT=4000
start "" /b node scripts/serve.mjs > gw.log 2> gw.err.log
