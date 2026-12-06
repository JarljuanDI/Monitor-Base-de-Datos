#!/usr/bin/env bash
#
# Levanta un backend desechable, le pasa la batería de autenticación y lo
# apaga. No toca tu base ni tu configuración: driver simulado y datos en un
# directorio temporal que se borra al salir.
#
set -u
raiz="$(cd "$(dirname "$0")/.." && pwd)"
puerto="${PUERTO:-8799}"

# Si el puerto ya está ocupado, el script hablaría con OTRO servidor y daría
# resultados sin sentido. Mejor parar aquí y decirlo.
if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$puerto/api/auth/session"; then
  echo "El puerto $puerto ya está ocupado. Para ese proceso, o usa:"
  echo "    PUERTO=8801 npm run test:auth"
  exit 1
fi

datos="$(mktemp -d)"
log="$datos/server.log"

USERS_FILE="$datos/users.json" CONFIG_FILE="$datos/config.json" \
AUDIT_FILE="$datos/audit.jsonl" PORT="$puerto" \
  node "$raiz/src/server.js" > "$log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null; rm -rf "$datos"' EXIT

for _ in $(seq 1 40); do
  curl -s -o /dev/null "http://127.0.0.1:$puerto/api/auth/session" && break
  sleep 0.25
done

# La contraseña del admin inicial se imprime una sola vez, en el log.
clave=$(grep -o 'Contraseña generada: [^\]*' "$log" | head -1 | sed 's/.*: //')
if [ -z "$clave" ]; then
  echo "El backend no arrancó. Su log:"
  cat "$log"
  exit 1
fi

API="http://127.0.0.1:$puerto/api" bash "$raiz/test/auth.sh" "$clave"

# ---------------------------------------------------------------------
# La recuperacion de acceso funciona SIN reiniciar el backend.
#
# reset-admin corre en otro proceso y escribe el mismo users.json. Si el
# servidor no relee el archivo, la clave nueva no vale y la herramienta de
# emergencia no sirve justo cuando hace falta.
# ---------------------------------------------------------------------
echo
echo "== 14. reset:admin surte efecto en caliente =="
nueva=$(USERS_FILE="$datos/users.json" node "$raiz/src/tools/reset-admin.js" \
  | grep -o 'Contraseña: .*' | sed 's/Contraseña: //' | tr -d '\r')
codigo_login=$(curl -s -o /dev/null -w '%{http_code}' \
  -X POST "http://127.0.0.1:$puerto/api/auth/login" \
  -H 'Content-Type: application/json' \
  -d "{\"username\":\"admin\",\"password\":\"$nueva\"}")
if [ "$codigo_login" = "200" ]; then
  echo "  OK   el backend acepta la clave restablecida sin reiniciar  200"
else
  echo "  MAL  el backend NO ve la clave restablecida                 dio $codigo_login"
  exit 1
fi
