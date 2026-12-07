#!/usr/bin/env bash
# Despliegue en la VM (corre como root). Lo invoca scripts/deploy/deploy-vps.sh:
#   bash remote-deploy.sh <sha>
# Espera el paquete /root/emiratos-import/emiratos-<sha>.tar.gz (git archive).
#
# Orden: respaldo de la base -> release nuevo -> build -> migraciones y programas
# -> cambio de version -> verificacion (si falla, vuelve a la version anterior)
# -> limpieza (queda la version activa y la anterior).
set -euo pipefail

SHA="$1"
APP=/opt/emiratos
IMPORT=/root/emiratos-import
BACKUPS=/var/backups/emiratos
APP_USER=emiratos
ENV_FILE=$APP/shared/.env
API_HEALTH=http://127.0.0.1:13032/api/health
WEB_CHECK=http://127.0.0.1:13033/login
KEEP=2 # releases y respaldos pre-deploy que se conservan

TS=$(date +%Y%m%d%H%M%S)
R=$APP/releases/$SHA-$TS
PKG=$IMPORT/emiratos-$SHA.tar.gz
PREV=$(readlink -f $APP/current || true)
step() { echo; echo "==> $*"; }
as_app() { sudo -u $APP_USER bash -c "export PATH=$APP/node/bin:\$PATH; set -a; . $ENV_FILE; set +a; $1"; }
http_ok() { [ "$(curl -s -o /dev/null -w '%{http_code}' "$1")" = 200 ]; }

[ -f "$PKG" ] || { echo "ERROR: no existe $PKG"; exit 1; }
[ "$(basename "${PREV:-x}" | cut -d- -f1)" = "$SHA" ] && echo "AVISO: la version activa ya es $SHA; se despliega igual."

step "Respaldo de la base"
(cd /tmp && sudo -u postgres pg_dump -Fc emiratos > "$BACKUPS/pre-deploy-$SHA-$TS.dump")
echo "$BACKUPS/pre-deploy-$SHA-$TS.dump"

step "Release $R"
mkdir -p "$R"
tar -xzf "$PKG" -C "$R"
ln -sfn /var/lib/emiratos/uploads "$R/apps/api/uploads"
chown -R $APP_USER: "$R"

step "Build"
cp "$R/scripts/deploy/build.sh" /tmp/emiratos-build.sh
chmod 755 /tmp/emiratos-build.sh
if ! sudo -u $APP_USER bash /tmp/emiratos-build.sh "$R" > "/tmp/build-$SHA.log" 2>&1 || ! grep -q "BUILD OK" "/tmp/build-$SHA.log"; then
  tail -30 "/tmp/build-$SHA.log"
  rm -rf "$R"
  echo "BUILD FALLIDO: no se cambio nada (log: /tmp/build-$SHA.log)"
  exit 1
fi
API_URL=$(grep -E '^NEXT_PUBLIC_API_URL=' $ENV_FILE | cut -d= -f2- | tr -d '"')
if [ -n "$API_URL" ] && ! grep -rqF "$API_URL" "$R/apps/web/.next/static"; then
  rm -rf "$R"
  echo "ERROR: la web no quedo compilada con NEXT_PUBLIC_API_URL=$API_URL; no se cambio nada"
  exit 1
fi
echo "BUILD OK"

step "Migraciones y programas del menu"
as_app "cd $R/apps/api && pnpm exec prisma migrate deploy 2>&1 | tail -4"
for f in "$R"/apps/api/prisma/register-*-programs.ts; do
  [ -f "$f" ] || continue
  as_app "cd $R/apps/api && pnpm exec tsx prisma/$(basename "$f") 2>&1 | tail -1"
done

step "Cambio de version"
ln -sfn "$R" $APP/current
systemctl restart emiratos-api emiratos-web
ok=0
for _ in $(seq 1 30); do
  if http_ok $API_HEALTH && http_ok $WEB_CHECK; then ok=1; break; fi
  sleep 2
done
if [ $ok != 1 ]; then
  echo "ERROR: la version nueva no responde (api $API_HEALTH, web $WEB_CHECK)"
  if [ -n "$PREV" ] && [ -d "$PREV" ]; then
    ln -sfn "$PREV" $APP/current
    systemctl restart emiratos-api emiratos-web
    echo "Se volvio a $PREV. Las migraciones ya aplicadas quedan (son aditivas); respaldo: $BACKUPS/pre-deploy-$SHA-$TS.dump"
  fi
  exit 1
fi
echo "Activa: $(readlink $APP/current)"

step "Limpieza (se conservan $KEEP releases y respaldos pre-deploy)"
cur=$(readlink -f $APP/current)
ls -dt $APP/releases/*/ | sed 's:/$::' | tail -n +$((KEEP + 1)) | while read -r old; do
  [ "$old" = "$cur" ] && continue
  rm -rf "$old" && echo "release borrado: $(basename "$old")"
done
ls -t $BACKUPS/pre-deploy-*.dump 2>/dev/null | tail -n +$((KEEP + 1)) | while read -r old; do
  rm -f "$old" && echo "respaldo borrado: $(basename "$old")"
done
find $IMPORT -maxdepth 1 -name 'emiratos-*.tar.gz' ! -name "emiratos-$SHA.tar.gz" -delete
echo "Releases: $(ls $APP/releases | tr '\n' ' ')"

echo
echo "DESPLIEGUE OK: $SHA"
