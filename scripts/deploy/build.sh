#!/usr/bin/env bash
# Compila un release en la VM. Lo ejecuta remote-deploy.sh como el usuario de la
# aplicacion: bash build.sh <carpeta-del-release>
# pipefail: un paso que falla corta el build aunque su salida pase por `tail`.
set -euo pipefail
R="$1"
export PATH=/opt/emiratos/node/bin:$PATH
set -a; . /opt/emiratos/shared/.env; set +a
export NEXT_TELEMETRY_DISABLED=1
cd "$R"
echo "pnpm $(pnpm -v)"
NODE_ENV=development pnpm install --frozen-lockfile 2>&1 | tail -15
cd apps/api
pnpm exec prisma generate 2>&1 | tail -3
pnpm build 2>&1 | tail -5
test -f dist/server.js || { echo "ERROR: falta apps/api/dist/server.js"; exit 1; }
cd ../web
pnpm build 2>&1 | tail -30
test -d .next/static || { echo "ERROR: falta apps/web/.next/static"; exit 1; }
echo "BUILD OK"
