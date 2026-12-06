#!/usr/bin/env bash
#
# Deja una VM Debian o Ubuntu recién creada lista para correr Sentinel DB.
#
#     curl -fsSL https://.../preparar-servidor.sh | sudo bash
#     # o, mejor, léelo antes y ejecútalo:
#     sudo ./scripts/preparar-servidor.sh
#
# Instala Docker desde el repositorio oficial —no desde el de la
# distribución, que suele ir varias versiones por detrás—, el agente de
# QEMU para que Proxmox pueda apagar y congelar la VM como es debido, y las
# actualizaciones de seguridad automáticas.
#
# Es idempotente: pasarlo dos veces no rompe nada.
#
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Esto necesita root:  sudo $0"
  exit 1
fi

# Lo provee el sistema, no el repositorio: shellcheck no puede seguirlo.
# shellcheck source=/dev/null
. /etc/os-release
distro="${ID}"
codename="${VERSION_CODENAME:-}"

case "$distro" in
  debian | ubuntu) ;;
  *)
    echo "Este script es para Debian o Ubuntu. Encontré: $distro"
    echo "En otra distribución, instala Docker a mano y salta al paso 3 de la guía."
    exit 1
    ;;
esac

paso() { printf '\n\033[1m== %s\033[0m\n' "$1"; }

paso "1 · Paquetes base"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ca-certificates curl gnupg git

paso "2 · Agente de QEMU"
# Sin esto, Proxmox no puede apagar la VM ordenadamente ni congelar el
# sistema de ficheros antes de un snapshot. Lo segundo importa aquí: la
# base del histórico es SQLite, y un snapshot tomado a mitad de una
# escritura se copia a medias.
apt-get install -y -qq qemu-guest-agent
systemctl enable --now qemu-guest-agent || true

paso "3 · Docker desde su repositorio oficial"
if ! command -v docker >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/${distro}/gpg" \
    -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc

  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/${distro} ${codename} stable" \
    > /etc/apt/sources.list.d/docker.list

  apt-get update -qq
  apt-get install -y -qq \
    docker-ce docker-ce-cli containerd.io \
    docker-buildx-plugin docker-compose-plugin
else
  echo "   Docker ya está instalado: $(docker --version)"
fi

# Que arranque solo al encender la máquina. Sin esto, un corte de luz deja
# el monitoreo apagado — y nadie se entera, porque lo que avisa es
# justamente lo que no arrancó.
systemctl enable --now docker

paso "4 · Actualizaciones de seguridad automáticas"
apt-get install -y -qq unattended-upgrades
dpkg-reconfigure -f noninteractive unattended-upgrades

paso "5 · Usuario y carpeta"
destino=/opt/sentinel
mkdir -p "$destino"

# El usuario que invocó sudo, para no tener que trabajar como root.
usuario="${SUDO_USER:-}"
if [ -n "$usuario" ] && [ "$usuario" != "root" ]; then
  # Ojo: pertenecer al grupo `docker` equivale a ser root en esta máquina,
  # porque se puede montar cualquier ruta del host dentro de un contenedor.
  # Es el precio de no escribir `sudo` delante de cada comando.
  usermod -aG docker "$usuario"
  chown "$usuario":"$usuario" "$destino"
  echo "   $usuario añadido al grupo docker (cierra y abre sesión para que aplique)"
fi

paso "Listo"
cat <<EOF

  Docker:  $(docker --version)
  Compose: $(docker compose version | head -1)
  Carpeta: $destino

  Lo que sigue:

    cd $destino
    git clone <tu-repo> .
    cp .env.prod.example .env
    chmod 600 .env
    nano .env                    # SENTINEL_DOMAIN y DATABASE_URL
    docker compose -f docker-compose.prod.yml up -d
    docker compose -f docker-compose.prod.yml logs api | grep -A4 "PRIMER ARRANQUE"

  Y en el host de Proxmox, para que la VM encienda sola:

    qm set <vmid> --onboot 1 --agent enabled=1

EOF
