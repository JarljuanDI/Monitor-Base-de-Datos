#!/usr/bin/env bash
#
# Empaqueta todo lo necesario para instalar Sentinel DB en un servidor
# **sin salida a internet**.
#
#     ./scripts/empaquetar-offline.sh [destino]
#
# Se ejecuta AQUÍ, en una máquina que sí tenga internet y Docker. Produce un
# único .tar.gz que se lleva al servidor por scp, USB o lo que haya.
#
# Dentro van tres cosas:
#   1. Las imágenes ya construidas (api, web y Caddy), porque allá no se
#      pueden ni descargar ni construir: `npm ci` también necesita internet.
#   2. Los paquetes .deb de Docker, por si la VM tampoco llega al repositorio
#      de Debian.
#   3. Los archivos del proyecto que hacen falta en tiempo de ejecución.
#
# Antes de complicarse: si puedes darle internet a la VM **durante la
# instalación** —moverla un rato a una VLAN con salida, o un proxy— el
# despliegue normal es mucho menos frágil que esto. Este script existe para
# cuando eso no es posible.
#
set -euo pipefail

raiz="$(cd "$(dirname "$0")/.." && pwd)"
destino="${1:-$raiz}"
fecha="$(date +%Y%m%d)"
nombre="sentinel-offline-${fecha}"
trabajo="$(mktemp -d)"
salida="$trabajo/$nombre"

# El nombre en clave de la Debian de la VM. Si usas otra, pásalo:
#   CODENAME=bookworm ./scripts/empaquetar-offline.sh
codename="${CODENAME:-trixie}"

trap 'rm -rf "$trabajo"' EXIT
mkdir -p "$salida/imagenes" "$salida/debs"

paso() { printf '\n\033[1m== %s\033[0m\n' "$1"; }

# Docker Desktop en Windows no entiende las rutas POSIX de Git Bash: un
# montaje con /tmp/... se crea vacío y el contenedor no ve nada. cygpath
# lo traduce; en Linux y macOS no existe y la ruta ya sirve tal cual.
ruta_docker() {
  if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi
}

if ! docker info >/dev/null 2>&1; then
  echo "Docker no responde. Arráncalo y vuelve a intentarlo."
  exit 1
fi

# ------------------------------------------------------------------
paso "1 · Construir las imágenes"

# Se construyen con `docker build` y no con `docker compose build` a
# propósito: el compose de producción exige SENTINEL_DOMAIN y DATABASE_URL,
# que aquí no tenemos ni hacen falta para compilar.
docker build -t sentinel-db-api "$raiz/api"
docker build -t sentinel-db-web \
  --build-arg VITE_AI_ENDPOINT=/api/diagnose \
  "$raiz"

# Caddy se usa tal cual viene de su registro.
docker pull caddy:2-alpine

# ------------------------------------------------------------------
paso "2 · Exportar las imágenes"

docker save sentinel-db-api sentinel-db-web caddy:2-alpine \
  | gzip -1 > "$salida/imagenes/sentinel.tar.gz"

printf '   %s\n' "$(du -h "$salida/imagenes/sentinel.tar.gz" | cut -f1) en imágenes"

# ------------------------------------------------------------------
paso "3 · Paquetes de Docker para Debian ${codename}"

# Se descargan desde un contenedor Debian limpio: es la única forma de
# conseguir los .deb correctos sin tener una Debian a mano.
#
# Aviso honesto: esto trae Docker y las dependencias que le falten a una
# Debian mínima. Si la imagen cloud de tu VM trae un conjunto distinto de
# paquetes base, `dpkg -i` podría pedir alguno más. El instalador del otro
# lado lo dirá con claridad en vez de fallar a medias.
if docker run --rm -v "$(ruta_docker "$salida/debs"):/salida" "debian:${codename}-slim" bash -c "
  set -e
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl >/dev/null
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo 'deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian ${codename} stable' \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -qq
  apt-get install -y -qq --download-only \
    docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin \
    qemu-guest-agent
  cp /var/cache/apt/archives/*.deb /salida/
"; then
  printf '   %s paquetes .deb\n' "$(find "$salida/debs" -name '*.deb' | wc -l)"
else
  echo
  echo "   No se pudieron descargar los .deb para Debian ${codename}."
  echo "   Puede que Docker todavía no publique para esa versión."
  echo "   Prueba con:  CODENAME=bookworm $0"
  echo
  echo "   El paquete seguirá siendo útil si la VM ya tiene Docker instalado."
  rmdir "$salida/debs" 2>/dev/null || true
fi

# ------------------------------------------------------------------
paso "4 · Archivos del proyecto"

# Solo lo que hace falta en el servidor. Ni código fuente ni node_modules:
# las imágenes ya vienen construidas.
for f in docker-compose.prod.yml Caddyfile .env.prod.example; do
  cp "$raiz/$f" "$salida/"
done
mkdir -p "$salida/scripts" "$salida/docs"
cp "$raiz/scripts/respaldo.sh" "$raiz/scripts/instalar-offline.sh" "$salida/scripts/"
cp "$raiz/docs/proxmox.md" "$salida/docs/"
chmod +x "$salida/scripts/"*.sh

cat > "$salida/LEEME.txt" <<'EOF'
Sentinel DB — paquete para instalación sin internet
===================================================

En el servidor, con el paquete ya descomprimido:

    sudo ./scripts/instalar-offline.sh

Eso instala Docker (si falta) y carga las imágenes. Después:

    cp .env.prod.example .env
    chmod 600 .env
    nano .env            # SENTINEL_DOMAIN y DATABASE_URL, como mínimo
    docker compose -f docker-compose.prod.yml up -d --no-build --pull never
    docker compose -f docker-compose.prod.yml logs api | grep -A4 "PRIMER ARRANQUE"

Las dos banderas del final importan: sin ellas, Docker intentaría
descargar o construir, y aquí no hay desde dónde.

En una red sin internet hay tres cosas que NO van a funcionar, y conviene
saberlo antes de buscar el fallo:

  * Let's Encrypt. Descomenta `tls internal` en el Caddyfile: Caddy emitirá
    el certificado con su propia CA.
  * El diagnóstico con IA. Deja ANTHROPIC_API_KEY vacía y la aplicación lo
    dirá honestamente («modo demo») en vez de dar errores de conexión.
  * El latido hacia healthchecks.io. Apunta HEARTBEAT_URL a algo interno,
    o deja que tu monitoreo corporativo consulte https://<dominio>/api/ping.
    Ver docs/proxmox.md.

Los canales de alerta que SÍ funcionan en una red interna: tu SMTP propio y
cualquier webhook interno. Telegram y Twilio necesitan salida a internet.
EOF

# ------------------------------------------------------------------
paso "5 · Empaquetar"

mkdir -p "$destino"
final="$(cd "$destino" && pwd)/${nombre}.tar.gz"
tar czf "$final" -C "$trabajo" "$nombre"

paso "Listo"
printf '\n  %s\n  %s\n\n  Llévalo al servidor y:\n    tar xzf %s\n    cd %s\n    sudo ./scripts/instalar-offline.sh\n\n' \
  "$(ruta_docker "$final")" \
  "$(du -h "$final" | cut -f1)" \
  "$(basename "$final")" \
  "$nombre"
