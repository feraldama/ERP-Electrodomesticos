#!/usr/bin/env bash
# Despliega en la VM el commit actual de master, en un solo comando:
#   pnpm deploy:vps
#
# Antes de tocar nada exige: rama master, sin cambios sin commitear y el commit ya
# subido a origin (lo desplegado siempre esta en GitHub). Luego empaqueta el commit
# (git archive), lo sube y corre scripts/deploy/remote-deploy.sh en la VM.
#
# Configuracion: scripts/deploy/deploy.env (no se versiona; ver deploy.env.example).
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
CONF=scripts/deploy/deploy.env
[ -f "$CONF" ] || { echo "Falta $CONF (copiar de scripts/deploy/deploy.env.example)"; exit 1; }
# shellcheck disable=SC1090
. "$CONF"
: "${DEPLOY_SSH:?Falta DEPLOY_SSH en $CONF (ej. root@servidor)}"
BRANCH=${DEPLOY_BRANCH:-master}

# En Windows la clave esta en el ssh-agent de Windows: usar su OpenSSH si existe.
WIN_SSH=/c/Windows/System32/OpenSSH
if [ -z "${SSH_BIN:-}" ] && [ -x "$WIN_SSH/ssh.exe" ]; then SSH_BIN=$WIN_SSH/ssh.exe; SCP_BIN=$WIN_SSH/scp.exe; fi
SSH_BIN=${SSH_BIN:-ssh}
SCP_BIN=${SCP_BIN:-scp}
native_path() { if command -v cygpath > /dev/null; then cygpath -w "$1"; else echo "$1"; fi; }

echo "==> Verificaciones"
[ "$(git rev-parse --abbrev-ref HEAD)" = "$BRANCH" ] || { echo "ERROR: hay que estar en la rama $BRANCH"; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "ERROR: hay cambios sin commitear"; exit 1; }
git fetch -q origin "$BRANCH"
[ "$(git rev-parse HEAD)" = "$(git rev-parse "origin/$BRANCH")" ] || {
  echo "ERROR: el commit actual no coincide con origin/$BRANCH (hacer push o pull antes)"
  exit 1
}
SHA=$(git rev-parse --short HEAD)
echo "commit $SHA ($(git log -1 --format=%s))"

echo "==> Paquete"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
git archive --format=tar.gz -o "$TMP/emiratos-$SHA.tar.gz" HEAD
cp scripts/deploy/remote-deploy.sh "$TMP/remote-deploy.sh"
"$SCP_BIN" -q -o BatchMode=yes "$(native_path "$TMP/emiratos-$SHA.tar.gz")" "$(native_path "$TMP/remote-deploy.sh")" "$DEPLOY_SSH:/root/emiratos-import/"
echo "subido a $DEPLOY_SSH"

"$SSH_BIN" -o BatchMode=yes "$DEPLOY_SSH" "bash /root/emiratos-import/remote-deploy.sh $SHA"
