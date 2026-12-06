#!/usr/bin/env bash
#
# Respaldo del volumen de datos de Sentinel DB.
#
# Ahí viven los usuarios, los secretos de los canales, la auditoría y el
# histórico. Es lo único del despliegue que no se puede reconstruir: las
# imágenes se vuelven a construir, la base vigilada no es nuestra, pero
# esto si se pierde, se perdió.
#
#     ./scripts/respaldo.sh [destino]
#
# Para dejarlo diario, en el crontab del servidor:
#     17 3 * * *  cd /opt/sentinel && ./scripts/respaldo.sh /var/backups/sentinel
#
set -euo pipefail

destino="${1:-.}"
proyecto="${COMPOSE_PROJECT_NAME:-sentinel}"
volumen="${proyecto}_datos"
archivo="sentinel-datos-$(date +%Y%m%d-%H%M%S).tar.gz"

if ! docker volume inspect "$volumen" >/dev/null 2>&1; then
  echo "No existe el volumen $volumen."
  echo "¿Está levantado el stack de producción, o cambiaste el nombre del proyecto?"
  exit 1
fi

mkdir -p "$destino"

# SQLite deja el WAL aparte. Si se copia la base sin sus -wal y -shm, lo
# que queda está incompleto — así que se copian los tres. El backend hace
# checkpoint al apagarse; en caliente, esto es lo correcto.
docker run --rm \
  -v "$volumen":/datos:ro \
  -v "$(cd "$destino" && pwd)":/respaldo \
  alpine tar czf "/respaldo/$archivo" -C /datos .

echo "Guardado: $destino/$archivo"
echo
echo "Para restaurarlo, con el stack parado:"
echo "  docker run --rm -v ${volumen}:/datos -v \"\$(pwd)\":/respaldo \\"
echo "    alpine sh -c 'rm -rf /datos/* && tar xzf /respaldo/$archivo -C /datos'"

# Conserva 30 copias y borra las demás: un respaldo que llena el disco deja
# de ser un respaldo y pasa a ser una caída.
# Los nombres los genera este mismo script (sentinel-datos-AAAAMMDD-HHMMSS
# .tar.gz), así que no hay caracteres raros que escapar, y ordenar por fecha
# con `find` sería bastante más enrevesado.
# shellcheck disable=SC2012
ls -1t "$destino"/sentinel-datos-*.tar.gz 2>/dev/null | tail -n +31 | while read -r viejo; do
  echo "Borrando copia antigua: $viejo"
  rm -f "$viejo"
done
