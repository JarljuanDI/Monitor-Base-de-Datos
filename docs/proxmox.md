# Sentinel DB en Proxmox

Guía concreta para dejarlo corriendo en una VM de Proxmox VE 8 o 9. Al
final del documento está lo que hay que vigilar después, que suele ser lo
que falta en estas guías.

---

## VM o contenedor LXC

**VM.** Docker dentro de un LXC funciona, mucha gente lo hace, y gasta la
mitad de memoria. Pero necesita el contenedor en modo privilegiado o con
`nesting=1`, arrastra rarezas con el almacenamiento en capas y con
`systemd`, y la propia documentación de Proxmox desaconseja esa
combinación.

Para una herramienta cuyo trabajo es avisarte a las tres de la mañana, el
ahorro de 300 MB no compensa depender de una configuración que el
fabricante no respalda. Si de todos modos prefieres LXC, el resto de la
guía aplica igual desde el paso 3; solo tendrás que crear el contenedor con
`features: nesting=1,keyctl=1`.

## Cuánto hierro

Medido sobre el stack ya corriendo, no estimado:

| Recurso | Cuánto | Por qué |
|---|---|---|
| vCPU | 2 | El muestreo es una consulta cada 15 s. El pico real es construir las imágenes |
| RAM | 2 GB | Los tres contenedores suman unos 200 MB; el resto es holgura del sistema |
| Disco | 20 GB | 8 del sistema, ~1 de imágenes, y el histórico: 30 días a 15 s son unas 172.000 filas, del orden de 30 MB |

Con 1 GB de RAM arranca, pero construir la imagen del frontend va justo.
Si vas a apuntar a varias bases en el futuro, sube la RAM antes que la CPU.

---

## 1 · Crear la VM

Desde la consola del host de Proxmox. Descarga la imagen cloud de la
Debian estable del momento — comprueba cuál es, el nombre en clave cambia:

```bash
cd /root
CODENAME=trixie          # revisa la estable actual en cloud.debian.org
wget "https://cloud.debian.org/images/cloud/${CODENAME}/latest/debian-13-genericcloud-amd64.qcow2"
```

```bash
VMID=120
STORAGE=local-lvm

qm create $VMID \
  --name sentinel \
  --memory 2048 --cores 2 \
  --net0 virtio,bridge=vmbr0 \
  --scsihw virtio-scsi-single \
  --ostype l26 \
  --agent enabled=1,fstrim_cloned_disks=1 \
  --onboot 1

# Importar la imagen como disco de arranque (Proxmox 8 en adelante).
qm set $VMID --scsi0 ${STORAGE}:0,import-from=/root/debian-13-genericcloud-amd64.qcow2,discard=on,ssd=1

# Cloud-init: usuario y clave SSH sin tener que entrar por consola.
qm set $VMID --ide2 ${STORAGE}:cloudinit
qm set $VMID --boot order=scsi0 --serial0 socket --vga serial0
qm set $VMID --ciuser sentinel --sshkeys ~/.ssh/id_ed25519.pub
qm set $VMID --ipconfig0 ip=dhcp

# La imagen cloud viene con 2 GB: hay que darle sitio.
qm resize $VMID scsi0 +18G

qm start $VMID
```

Dos opciones de `qm create` que importan y se olvidan:

- **`--onboot 1`** — la VM enciende sola cuando enciende el host. Sin esto,
  un corte de luz deja el monitoreo apagado, y lo que avisaría es
  justamente lo que no arrancó.
- **`--agent enabled=1`** — deja que Proxmox apague la VM ordenadamente y
  congele el sistema de ficheros antes de un snapshot. Lo segundo importa
  aquí: el histórico es SQLite, y un snapshot tomado a mitad de una
  escritura se copia a medias.

### IP fija

Para que el dominio apunte a algo estable, o reserva la IP en el DHCP por
MAC, o pásala por cloud-init:

```bash
qm set $VMID --ipconfig0 ip=192.168.1.50/24,gw=192.168.1.1
qm set $VMID --nameserver 1.1.1.1
```

## 2 · Preparar el sistema

Entra por SSH y ejecuta el script del repositorio. Léelo antes: instala
Docker desde su repositorio oficial, el agente de QEMU y las
actualizaciones de seguridad automáticas.

```bash
ssh sentinel@192.168.1.50
git clone <tu-repo> /tmp/sentinel && sudo /tmp/sentinel/scripts/preparar-servidor.sh
```

Cierra y vuelve a abrir la sesión para que tu usuario entre en el grupo
`docker`.

> Pertenecer al grupo `docker` equivale a ser root en esa máquina: se puede
> montar cualquier ruta del host dentro de un contenedor. Es el precio de
> no escribir `sudo` delante de cada comando; si prefieres no pagarlo, no
> añadas el usuario al grupo y usa `sudo docker`.

## 3 · Desplegar

```bash
cd /opt/sentinel
git clone <tu-repo> .
cp .env.prod.example .env
chmod 600 .env
nano .env                      # SENTINEL_DOMAIN y DATABASE_URL, como mínimo

docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml logs api | grep -A4 "PRIMER ARRANQUE"
```

Esa contraseña se imprime **una sola vez**. Si se pierde —y se pierde, en
cuanto reconstruyas el contenedor—:

```bash
docker compose -f docker-compose.prod.yml exec api npm run reset:admin
```

## 4 · El certificado

Si `SENTINEL_DOMAIN` resuelve desde internet y el puerto 80 está abierto,
Caddy pide el certificado a Let's Encrypt sin que hagas nada.

Para un dominio interno —lo normal en una red corporativa— descomenta
`tls internal` en el `Caddyfile`. Caddy emite con su propia CA, y los
navegadores avisarán hasta que la instales en los equipos:

```bash
docker compose -f docker-compose.prod.yml cp \
  caddy:/data/caddy/pki/authorities/local/root.crt sentinel-ca.crt
```

---

---

## Sin salida a internet

Una red interna aislada es el caso normal en una empresa, y rompe más cosas
de las que parece. Conviene verlas todas antes de empezar, porque
descubrirlas de una en una el día del despliegue es lo que convierte dos
horas en dos días.

### Lo primero: ¿de verdad no hay forma?

Antes de montar todo el camino offline, vale la pena preguntar si se puede
dar internet a la VM **solo durante la instalación** — moverla un rato a
una VLAN con salida, o usar el proxy corporativo. El despliegue normal es
bastante menos frágil que el paquete, y son veinte minutos.

Si la respuesta es no, sigue leyendo.

### Qué deja de funcionar

| Cosa | Qué pasa | Qué hacer |
|---|---|---|
| Descargar imágenes | `docker compose up --build` no puede | Llevarlas construidas, con el paquete de abajo |
| `npm ci` al construir | Tampoco puede | Lo mismo: las imágenes ya vienen con las dependencias dentro |
| Let's Encrypt | No puede validar el dominio | Descomentar `tls internal` en el `Caddyfile` |
| Diagnóstico con IA | No alcanza a `api.anthropic.com` | Dejar `ANTHROPIC_API_KEY` vacía: dirá «modo demo» en vez de dar errores |
| Latido a healthchecks.io | No sale | Ver más abajo, tiene su propia solución |
| Telegram y SMS | No salen | Usar el SMTP interno o un webhook interno |

### El paquete

Se genera en una máquina **con** internet y Docker — tu PC sirve:

```bash
./scripts/empaquetar-offline.sh
```

Produce un `.tar.gz` de unos 250 MB con las tres imágenes ya construidas,
los paquetes `.deb` de Docker para Debian, y los archivos que hacen falta
en el servidor. Ni código fuente ni `node_modules`: allá no se compila nada.

En el servidor:

```bash
tar xzf sentinel-offline-AAAAMMDD.tar.gz
cd sentinel-offline-AAAAMMDD
sudo ./scripts/instalar-offline.sh

cp .env.prod.example .env
chmod 600 .env
nano .env
docker compose -f docker-compose.prod.yml up -d --no-build --pull never
```

**Las dos banderas del final no son opcionales.** Sin `--no-build`, Docker
intentaría construir una imagen cuyo código no está en el paquete; sin
`--pull never`, intentaría descargar. Las dos fallarían sin decir claramente
por qué.

Si la VM usa otra versión de Debian, indícalo al empaquetar:

```bash
CODENAME=bookworm ./scripts/empaquetar-offline.sh
```

> Los `.deb` se descargan desde un contenedor Debian limpio, así que traen
> Docker y las dependencias que le falten a una Debian mínima. Si la imagen
> cloud de tu VM trae un conjunto distinto, `dpkg -i` podría pedir alguna
> más — el instalador lo dice con claridad en vez de fallar a medias.

### Quién vigila al vigilante sin internet

El latido hacia healthchecks.io no sale de la red. Hay dos caminos, y no
son equivalentes:

**Si tienes monitoreo corporativo que reciba webhooks** (Zabbix con un
trapper HTTP, por ejemplo), apunta `HEARTBEAT_URL` ahí. Es la opción buena:
conserva la distinción entre «muerto» y «vivo pero atascado», que es
justamente la que engaña — un proceso con el temporizador parado responde a
`/api/ping`, sale `healthy` en `docker ps` y no vigila nada.

**Si solo puedes hacer que algo consulte una URL**, deja que tu monitoreo
pregunte por `https://<dominio>/api/ping` cada minuto y avise si deja de
responder. Es más simple y no necesita nada de Sentinel, pero **no detecta
el caso del zombi**: `/api/ping` responde aunque el bucle de monitoreo esté
parado. Si acabas aquí, asúmelo a conciencia; no es lo mismo.

Lo que no vale es dejarlo sin configurar y confiar en que ya te enterarás.

## Respaldos: hacen falta los dos

No son redundantes, responden a preguntas distintas.

**`vzdump`, desde Proxmox.** Restaura la máquina entera. Es lo que quieres
si el disco del host muere.

```bash
vzdump $VMID --mode snapshot --storage local --compress zstd --mailto tu@correo
```

Con el agente de QEMU activo, `--mode snapshot` congela el sistema de
ficheros antes de copiar, así que la base del histórico sale consistente.
Sin el agente, no: saldría como si hubieras tirado del cable. En la interfaz
está en **Datacenter → Backup**, para dejarlo programado.

**`scripts/respaldo.sh`, desde la VM.** Copia solo el volumen de datos
—usuarios, secretos de los canales, auditoría e histórico— en un `.tar.gz`
de unos pocos MB. Es lo que quieres cuando alguien borró un usuario por
error y no vas a restaurar la máquina entera por eso.

```bash
17 3 * * *  cd /opt/sentinel && ./scripts/respaldo.sh /var/backups/sentinel
```

Restaurar solo los datos, con el stack parado:

```bash
docker compose -f docker-compose.prod.yml down
docker run --rm -v sentinel_datos:/datos -v "$(pwd)":/respaldo \
  alpine sh -c 'rm -rf /datos/* && tar xzf /respaldo/sentinel-datos-AAAAMMDD-HHMMSS.tar.gz -C /datos'
docker compose -f docker-compose.prod.yml up -d
```

---

## Después de instalarlo

Lo que suele faltar en estas guías y acaba doliendo:

**Comprueba que vuelve solo.** No lo supongas: reinicia la VM una vez y
mira que todo levante.

```bash
sudo reboot
# un minuto después
curl -sk -o /dev/null -w '%{http_code}\n' https://localhost/api/ping
```

**Configura el vigilante externo.** Es lo único que avisa si la que se cae
es esta VM; sin esto, su caída es silenciosa.

- **Con salida a internet:** un check en
  [healthchecks.io](https://healthchecks.io) —plan gratis, de sobra— y su
  URL en `HEARTBEAT_URL`.
- **En una red aislada:** apunta `HEARTBEAT_URL` a tu monitoreo
  corporativo, o deja que él consulte `/api/ping`. Las dos opciones y sus
  diferencias están arriba, en «Sin salida a internet».

En el servicio que recibas, ajusta el periodo a algo **mayor** que
`HEARTBEAT_SECONDS`, para que un latido que se retrasa no dispare la alarma.

Y compruébalo de verdad antes de darlo por hecho: para el stack y mira que
la alarma llegue a donde tenga que llegar.

```bash
docker compose -f docker-compose.prod.yml stop
# espera el periodo que configuraste y comprueba que te avisó
docker compose -f docker-compose.prod.yml start
```

**Las reglas de red son otra solicitud, a otro equipo.** El GRANT lo da el
DBA; abrir el cortafuegos, la gente de redes. Olvidar la segunda es lo que
suele dejar un despliegue a medias el día de la puesta en marcha.

En la aplicación, **Permisos necesarios → tu motor → Reglas de red** tiene
la lista completa con un botón para copiarla en texto plano y pegarla en el
ticket. Incluye lo que entra, lo que sale hacia la base y lo que sale hacia
internet.

Dos avisos que salen de ahí y conviene leer antes:

- **En Oracle RAC no basta con abrir el SCAN.** El listener del SCAN
  redirige al cliente a la VIP de un nodo, así que hay que abrir también
  cada VIP en el 1521. Si no, la conexión funciona a veces y falla otras
  según a qué nodo te manden — y eso se diagnostica muy mal.
- **Ninguna entrada desde la base hacia esta VM.** La conexión siempre la
  abre Sentinel. Si redes te la ofrece, no la aceptes.

Compruébalo desde la VM antes de desplegar, y contra cada VIP, no solo
contra el SCAN:

```bash
nc -vz scan.tuempresa.cl 1521
nc -vz nodo1-vip.tuempresa.cl 1521
nc -vz nodo2-vip.tuempresa.cl 1521
```

**El `.env` lleva contraseñas.** Ya va en modo 600, pero no acaba en el
repositorio: `.gitignore` lo cubre. Si clonas el proyecto en el servidor,
el `.env` se crea allí y se queda allí.

**Actualizar es reconstruir.** Las actualizaciones del sistema son
automáticas; las de Sentinel, no:

```bash
cd /opt/sentinel && git pull
docker compose -f docker-compose.prod.yml up -d --build
```

Haz un respaldo del volumen antes, y ten a mano `reset:admin` por si la
actualización recrea el contenedor y pierdes la sesión.
