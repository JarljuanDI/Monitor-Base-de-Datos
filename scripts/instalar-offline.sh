#!/usr/bin/env bash
#
# Instala Sentinel DB en un servidor sin salida a internet, desde el
# paquete que produce `empaquetar-offline.sh`.
#
#     sudo ./scripts/instalar-offline.sh
#
# Instala Docker desde los .deb que vienen dentro (si no está ya), carga las
# imágenes y deja todo listo para arrancar. No descarga nada.
#
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Esto necesita root:  sudo $0"
  exit 1
fi

raiz="$(cd "$(dirname "$0")/.." && pwd)"
paso() { printf '\n\033[1m== %s\033[0m\n' "$1"; }

# ------------------------------------------------------------------
paso "1 · Docker"

if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  echo "   Ya está:  $(docker --version)"
else
  if [ ! -d "$raiz/debs" ] || [ -z "$(find "$raiz/debs" -name '*.deb' -print -quit)" ]; then
    cat <<'EOF'
   No hay Docker instalado y el paquete no trae los .deb.

   Opciones, de menos a más trabajo:
     · Instálalo desde el mirror interno de Debian de tu empresa, si lo hay:
         apt-get install docker-ce docker-ce-cli containerd.io \
                         docker-buildx-plugin docker-compose-plugin
     · Vuelve a generar el paquete en la otra máquina indicando la versión
       correcta de Debian:  CODENAME=bookworm ./scripts/empaquetar-offline.sh
EOF
    exit 1
  fi

  echo "   Instalando desde los .deb del paquete…"
  # `dpkg -i` con todos a la vez resuelve el orden entre ellos. Si falta
  # alguna dependencia del sistema base, lo dirá aquí y no a medias.
  if ! dpkg -i "$raiz"/debs/*.deb; then
    echo
    echo "   Faltan dependencias del sistema. Con un mirror interno se arregla con:"
    echo "     apt-get -f install"
    echo "   Sin mirror, hay que añadir esos .deb al paquete desde la otra máquina."
    exit 1
  fi
fi

systemctl enable --now docker
# Que arranque al encender: sin esto, un corte de luz deja el monitoreo
# apagado y nadie se entera, porque lo que avisaría es lo que no arrancó.

# ------------------------------------------------------------------
paso "2 · Cargar las imágenes"

archivo="$raiz/imagenes/sentinel.tar.gz"
if [ ! -f "$archivo" ]; then
  echo "   No encuentro $archivo. ¿Descomprimiste el paquete entero?"
  exit 1
fi

gunzip -c "$archivo" | docker load

echo
docker images --format '   {{.Repository}}:{{.Tag}}  {{.Size}}' \
  | grep -E 'sentinel-db|caddy' || true

# ------------------------------------------------------------------
paso "3 · Usuario"

usuario="${SUDO_USER:-}"
if [ -n "$usuario" ] && [ "$usuario" != "root" ]; then
  # Ojo: el grupo `docker` equivale a root en esta máquina.
  usermod -aG docker "$usuario"
  echo "   $usuario añadido al grupo docker (cierra y abre sesión)"
fi

# ------------------------------------------------------------------
paso "Listo"
cat <<EOF

  Lo que sigue:

    cp .env.prod.example .env
    chmod 600 .env
    nano .env            # SENTINEL_DOMAIN y DATABASE_URL, como mínimo

    docker compose -f docker-compose.prod.yml up -d --no-build --pull never
    docker compose -f docker-compose.prod.yml logs api | grep -A4 "PRIMER ARRANQUE"

  Las dos banderas del final no son opcionales aquí: sin ellas Docker
  intentará descargar o construir, y en esta red no hay desde dónde.

  Y antes de arrancar, descomenta \`tls internal\` en el Caddyfile: sin
  internet, Let's Encrypt no puede validar el dominio.

EOF
