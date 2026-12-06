#!/usr/bin/env bash
#
# Recorrido completo de autenticación y roles.
#
# Arranca un backend aislado (driver simulado, datos en un directorio
# temporal), recorre los tres roles y comprueba, una por una, qué deja y qué
# no deja hacer cada uno. No toca ninguna base real ni la configuración que
# tengas guardada.
#
#     npm run test:auth          # desde ./api
#
# Dos de estas comprobaciones existen porque encontraron fallos de verdad:
# el logout que no revocaba en el servidor, y el bloqueo por IP que dejaba
# fuera a toda la oficina. Si alguna vez molestan, es que algo se rompió.
#
set -u
API=${API:-http://127.0.0.1:8799/api}
JAR_DIR="$(mktemp -d)"
ADMIN_PASS="$1"
NUEVA_ADMIN='Clave-Admin-2026-xyz'
PASS_VISOR='Clave-Visor-2026-xyz'
PASS_OPER='Clave-Operador-2026-xyz'

ok=0; fallos=0

# comprueba <descripcion> <esperado> <obtenido>
comprueba() {
  if [ "$2" = "$3" ]; then
    printf '  OK   %-58s %s\n' "$1" "$3"; ok=$((ok+1))
  else
    printf '  MAL  %-58s esperaba %s, dio %s\n' "$1" "$2" "$3"; fallos=$((fallos+1))
  fi
}

# codigo <jar> <metodo> <ruta> [json]
codigo() {
  local jar=$1 m=$2 ruta=$3 body=${4:-}
  if [ -n "$body" ]; then
    curl -s -o /dev/null -w '%{http_code}' -X "$m" "$API$ruta" \
      -b "$jar" -c "$jar" -H 'Content-Type: application/json' -d "$body"
  else
    curl -s -o /dev/null -w '%{http_code}' -X "$m" "$API$ruta" -b "$jar" -c "$jar"
  fi
}

cuerpo() {
  local jar=$1 m=$2 ruta=$3 body=${4:-}
  if [ -n "$body" ]; then
    curl -s -X "$m" "$API$ruta" -b "$jar" -c "$jar" -H 'Content-Type: application/json' -d "$body"
  else
    curl -s -X "$m" "$API$ruta" -b "$jar" -c "$jar"
  fi
}

A="$JAR_DIR/admin.jar"; V="$JAR_DIR/visor.jar"; O="$JAR_DIR/oper.jar"; X="$JAR_DIR/anon.jar"

echo
echo "== 1. Sin sesion =="
comprueba "GET /metrics sin cookie" 401 "$(codigo "$X" GET /metrics)"
comprueba "GET /sessions sin cookie" 401 "$(codigo "$X" GET /sessions)"
comprueba "GET /events (SSE) sin cookie" 401 "$(codigo "$X" GET /events)"
comprueba "GET /users sin cookie" 401 "$(codigo "$X" GET /users)"
comprueba "ruta inexistente sin cookie" 401 "$(codigo "$X" GET /no-existe)"
comprueba "GET /auth/session responde, sin 401" 200 "$(codigo "$X" GET /auth/session)"
# La sonda de vida la llama Docker, que no tiene credenciales ni debe tenerlas.
comprueba "GET /ping es publico (healthcheck)" 200 "$(codigo "$X" GET /ping)"
comprueba "  y no cuenta nada de la base" '{"ok":true}' "$(cuerpo "$X" GET /ping)"
comprueba "GET /health NO es publico" 401 "$(codigo "$X" GET /health)"
comprueba "  y dice que no hay sesion" "false" \
  "$(cuerpo "$X" GET /auth/session | python -c 'import sys,json;print(str(json.load(sys.stdin)["authenticated"]).lower())')"

echo
echo "== 2. Login =="
comprueba "contrasena incorrecta" 401 "$(codigo "$A" POST /auth/login '{"username":"admin","password":"no-es-esta-xxxx"}')"
comprueba "usuario inexistente" 401 "$(codigo "$A" POST /auth/login '{"username":"fantasma","password":"loquesea1234"}')"
comprueba "sin cuerpo" 400 "$(codigo "$A" POST /auth/login '{}')"
rm -f "$A"
comprueba "credenciales correctas" 200 "$(codigo "$A" POST /auth/login "{\"username\":\"admin\",\"password\":\"$ADMIN_PASS\"}")"

echo
echo "== 3. Cambio de contrasena obligatorio =="
comprueba "GET /metrics con el cambio pendiente" 403 "$(codigo "$A" GET /metrics)"
comprueba "GET /users con el cambio pendiente" 403 "$(codigo "$A" GET /users)"
comprueba "contrasena actual equivocada" 403 "$(codigo "$A" POST /auth/password '{"current":"xxxxxxxxxxxx","next":"Clave-Nueva-123456"}')"
comprueba "nueva demasiado corta" 400 "$(codigo "$A" POST /auth/password "{\"current\":\"$ADMIN_PASS\",\"next\":\"corta\"}")"
comprueba "cambio correcto" 200 "$(codigo "$A" POST /auth/password "{\"current\":\"$ADMIN_PASS\",\"next\":\"$NUEVA_ADMIN\"}")"
comprueba "ya se puede trabajar" 200 "$(codigo "$A" GET /metrics)"
comprueba "la contrasena vieja ya no entra" 401 "$(codigo "$X" POST /auth/login "{\"username\":\"admin\",\"password\":\"$ADMIN_PASS\"}")"

echo
echo "== 4. El admin crea los otros dos =="
comprueba "crear visor" 200 "$(codigo "$A" POST /users "{\"username\":\"visor\",\"name\":\"Ana Visor\",\"role\":\"viewer\",\"password\":\"$PASS_VISOR\"}")"
comprueba "crear operador" 200 "$(codigo "$A" POST /users "{\"username\":\"oper\",\"name\":\"Beto Operador\",\"role\":\"operator\",\"password\":\"$PASS_OPER\"}")"
comprueba "usuario repetido" 400 "$(codigo "$A" POST /users "{\"username\":\"visor\",\"name\":\"x\",\"role\":\"viewer\",\"password\":\"$PASS_VISOR\"}")"
comprueba "nombre de usuario invalido" 400 "$(codigo "$A" POST /users '{"username":"Con Mayusculas","name":"x","role":"viewer","password":"Clave-Larga-12345"}')"
comprueba "rol inventado" 400 "$(codigo "$A" POST /users '{"username":"otro","name":"x","role":"dios","password":"Clave-Larga-12345"}')"
comprueba "contrasena floja" 400 "$(codigo "$A" POST /users '{"username":"otro","name":"x","role":"viewer","password":"1234"}')"

echo
echo "== 5. Entran los tres =="
comprueba "login visor" 200 "$(codigo "$V" POST /auth/login "{\"username\":\"visor\",\"password\":\"$PASS_VISOR\"}")"
comprueba "login operador" 200 "$(codigo "$O" POST /auth/login "{\"username\":\"oper\",\"password\":\"$PASS_OPER\"}")"

echo
echo "== 6. Lo que puede un VISOR =="
comprueba "ver metricas" 200 "$(codigo "$V" GET /metrics)"
comprueba "ver sesiones" 200 "$(codigo "$V" GET /sessions)"
comprueba "ver agentes" 200 "$(codigo "$V" GET /agents)"
comprueba "ver entregas" 200 "$(codigo "$V" GET /notifications/deliveries)"
comprueba "NO pausar un agente" 403 "$(codigo "$V" POST /agents/locks/running '{"running":false}')"
comprueba "NO cerrar una sesion" 403 "$(codigo "$V" POST /sessions/123/kill '{"reason":"prueba"}')"
comprueba "NO pedir diagnostico" 403 "$(codigo "$V" POST /diagnose '{"kind":"health"}')"
comprueba "NO probar un canal" 403 "$(codigo "$V" POST /notifications/channels/webhook/test)"
comprueba "NO ver la config de notificaciones" 403 "$(codigo "$V" GET /notifications)"
comprueba "NO tocar umbrales" 403 "$(codigo "$V" PUT /thresholds '{"cpu":50}')"
comprueba "NO ver la auditoria" 403 "$(codigo "$V" GET /audit)"
comprueba "NO listar usuarios" 403 "$(codigo "$V" GET /users)"
comprueba "NO crear usuarios" 403 "$(codigo "$V" POST /users '{"username":"colado","name":"x","role":"admin","password":"Clave-Larga-12345"}')"

echo
echo "== 7. Lo que anade un OPERADOR =="
comprueba "ver metricas" 200 "$(codigo "$O" GET /metrics)"
comprueba "SI pausar un agente" 200 "$(codigo "$O" POST /agents/storage/running '{"running":false}')"
comprueba "SI reactivarlo" 200 "$(codigo "$O" POST /agents/storage/running '{"running":true}')"
comprueba "SI probar un canal" 200 "$(codigo "$O" POST /notifications/channels/webhook/test)"
comprueba "cerrar sesion: 403 por ALLOW_KILL, no por rol" 403 "$(codigo "$O" POST /sessions/123/kill '{"reason":"prueba"}')"
comprueba "NO ver la config de notificaciones" 403 "$(codigo "$O" GET /notifications)"
comprueba "NO tocar umbrales" 403 "$(codigo "$O" PUT /thresholds '{"cpu":50}')"
comprueba "NO ver la auditoria" 403 "$(codigo "$O" GET /audit)"
comprueba "NO listar usuarios" 403 "$(codigo "$O" GET /users)"

echo
echo "== 8. Lo que solo puede el ADMIN =="
comprueba "ver la config de notificaciones" 200 "$(codigo "$A" GET /notifications)"
comprueba "tocar umbrales" 200 "$(codigo "$A" PUT /thresholds '{"cpu":77}')"
comprueba "ver la auditoria" 200 "$(codigo "$A" GET /audit)"
comprueba "listar usuarios" 200 "$(codigo "$A" GET /users)"

echo
echo "== 9. Barandillas =="
ID_ADMIN=$(cuerpo "$A" GET /users | python -c 'import sys,json;print([u["id"] for u in json.load(sys.stdin)["users"] if u["username"]=="admin"][0])')
ID_VISOR=$(cuerpo "$A" GET /users | python -c 'import sys,json;print([u["id"] for u in json.load(sys.stdin)["users"] if u["username"]=="visor"][0])')
comprueba "no quitarse a si mismo el admin" 400 "$(codigo "$A" PUT "/users/$ID_ADMIN" '{"role":"viewer"}')"
comprueba "no deshabilitarse a si mismo" 400 "$(codigo "$A" PUT "/users/$ID_ADMIN" '{"disabled":true}')"
comprueba "no borrarse a si mismo" 400 "$(codigo "$A" DELETE "/users/$ID_ADMIN")"
comprueba "subir a un visor a operador" 200 "$(codigo "$A" PUT "/users/$ID_VISOR" '{"role":"operator"}')"
comprueba "  y su sesion queda invalidada" 401 "$(codigo "$V" GET /metrics)"
comprueba "deshabilitar al operador" 200 "$(codigo "$A" PUT "/users/$ID_VISOR" '{"disabled":true}')"
comprueba "  y ya no puede entrar" 401 "$(codigo "$V" POST /auth/login "{\"username\":\"visor\",\"password\":\"$PASS_VISOR\"}")"

echo
echo "== 10. Freno a la fuerza bruta =="
for i in 1 2 3 4 5; do codigo "$X" POST /auth/login '{"username":"oper","password":"mal-mal-mal-1"}' > /dev/null; done
comprueba "tras 5 fallos, bloqueado" 429 "$(codigo "$X" POST /auth/login '{"username":"oper","password":"mal-mal-mal-1"}')"
comprueba "  incluso con la buena" 429 "$(codigo "$X" POST /auth/login "{\"username\":\"oper\",\"password\":\"$PASS_OPER\"}")"
comprueba "  pero el admin sigue entrando" 200 "$(codigo "$X" POST /auth/login "{\"username\":\"admin\",\"password\":\"$NUEVA_ADMIN\"}")"

echo
echo "== 11. /auth/session dice quien eres =="
comprueba "nombre de usuario" "admin"   "$(cuerpo "$A" GET /auth/session | python -c 'import sys,json;print(json.load(sys.stdin)["user"]["username"])')"
comprueba "rol" "admin"   "$(cuerpo "$A" GET /auth/session | python -c 'import sys,json;print(json.load(sys.stdin)["user"]["role"])')"
comprueba "el hash NUNCA viaja" 0 "$(cuerpo "$A" GET /auth/session | grep -c 'scrypt\$' || true)"
comprueba "ni el campo password" 0 "$(cuerpo "$A" GET /auth/session | grep -c '"password"' || true)"

echo
echo "== 12. Cerrar sesion revoca EN EL SERVIDOR =="
# Se guarda el valor del token para reenviarlo a mano: borrar la cookie del
# navegador es facil, lo que importa es que el backend la invalide.
TOK=$(grep sentinel_sid "$A" | awk '{print $7}')
comprueba "el token sirve antes del logout" 200   "$(curl -s -o /dev/null -w '%{http_code}' -H "Cookie: sentinel_sid=$TOK" "$API/metrics")"
comprueba "logout" 200 "$(codigo "$A" POST /auth/logout)"
comprueba "  la cookie borrada ya no vale" 401 "$(codigo "$A" GET /metrics)"
comprueba "  y el token reenviado a mano TAMPOCO" 401   "$(curl -s -o /dev/null -w '%{http_code}' -H "Cookie: sentinel_sid=$TOK" "$API/metrics")"

echo
echo "== 13. Un token inventado no entra =="
comprueba "token falso" 401   "$(curl -s -o /dev/null -w '%{http_code}' -H 'Cookie: sentinel_sid=inventado-por-mi' "$API/metrics")"
comprueba "cookie vacia" 401   "$(curl -s -o /dev/null -w '%{http_code}' -H 'Cookie: sentinel_sid=' "$API/metrics")"

echo
printf '  %s correctas, %s fallos\n' "$ok" "$fallos"
rm -rf "$JAR_DIR"
[ "$fallos" -eq 0 ]
