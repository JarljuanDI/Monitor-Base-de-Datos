# Sentinel DB

Monitor de bases de datos con agentes que vigilan solos, historial de
incidentes y un panel de diagnóstico asistido por IA.

- **Cinco agentes** corriendo en el backend: bloqueos, rendimiento,
  consultas lentas, almacenamiento y disponibilidad. Siguen vigilando con
  el navegador cerrado.
- **Alertas** por correo (SMTP), Google Chat, Telegram, SMS o webhook, con
  agrupación y silencio para que un incidente largo no genere cuarenta
  avisos.
- **Historial** de métricas e incidentes que sobrevive al reinicio.
- **PostgreSQL y Oracle RAC**, elegidos por la URL de conexión.
- **Usuarios y roles**: visor, operador y administrador, aplicados en el
  servidor.

> **Estado.** Verificado contra PostgreSQL real. El driver de Oracle está
> escrito y su lógica probada, pero **nunca ha hablado con una instancia
> Oracle real**: antes de confiar en él, corre `npm run probar:oracle`
> (ver «Oracle, y por qué RAC lo cambia todo»).

---

## Instalación

### Lo único que hace falta

**Docker Desktop.** Nada más: ni Node, ni PostgreSQL, ni configurar nada
en tu equipo.

### 1 · Probarlo sin tocar ninguna base, en dos minutos

```bash
git clone <url-del-repo> sentinel && cd sentinel
docker compose up -d
```

Levanta tres contenedores: la aplicación, el backend y una base PostgreSQL
de demostración con 805.000 filas y problemas sembrados a propósito
(índices que faltan, consultas lentas, bloqueos). Sirve para ver cómo se
comporta antes de apuntarlo a algo real.

Saca la contraseña del administrador y entra en **http://localhost:8080**:

```bash
docker compose logs api | grep -A4 "PRIMER ARRANQUE"
```

Si la pierdes —y se pierde en cuanto reconstruyas el contenedor—:

```bash
docker compose exec api npm run reset:admin
```

### 2 · Apuntarlo a tu propia base

Cada quien usa la suya: lo único que cambia es una variable.

**Primero, pídele a tu DBA un usuario de solo lectura.** Los `GRANT`
exactos están dentro de la propia aplicación, en **Permisos necesarios**
(botón abajo a la izquierda), con una pestaña por motor y un botón para
copiarlos. Ahí mismo está la pestaña **Reglas de red**, que es la otra
solicitud que hay que hacer y que suele olvidarse.

Después, crea tu `.env`:

```bash
cp .env.example .env
```

Y pon tu conexión. **El esquema de la URL decide el motor**, no hay otra
variable que tocar:

```bash
# PostgreSQL
DATABASE_URL=postgres://sentinel_ro:tu-clave@tu-host:5432/tu-base

# Oracle (el nombre del servicio, no el SID)
DATABASE_URL=oracle://sentinel_ro:tu-clave@tu-scan:1521/TU_SERVICIO
```

> Si la contraseña lleva `@`, `/`, `:` o `#`, escápalos en la URL:
> `%40`, `%2F`, `%3A`, `%23`. Es el error más común al configurarlo.

Levanta de nuevo y ya está mirando tu base:

```bash
docker compose up -d
```

Para quitar de en medio la base de demostración cuando ya no la necesites,
usa el compose de producción, que no la incluye — ver «Desplegarlo en un
servidor».

### 3 · Lo que conviene ajustar

| Variable | Por defecto | Para qué |
|---|---|---|
| `ALLOW_KILL_SESSION` | `false` | Cerrar sesiones desde la herramienta. Apagado a propósito |
| `ANTHROPIC_API_KEY` | vacía | El diagnóstico con IA. Sin ella responde en modo demo y el resto funciona igual |
| `AI_REDACT` | `true` | Tapa los literales de las consultas antes de enviarlas al modelo |
| `HEARTBEAT_URL` | vacía | Quién avisa si Sentinel se cae. Ver «Nadie vigila al vigilante» |
| `SAMPLE_SECONDS` | `15` | Cada cuánto se toma una muestra de métricas |

Están todas documentadas en `.env.example`.

### 4 · Dar acceso a tus compañeros

Entras como administrador y los creas en **Usuarios**, cada uno con su rol:

| Rol | Puede |
|---|---|
| **Visor** | Mirarlo todo. No actúa sobre la base ni cambia nada |
| **Operador** | Además cierra sesiones, pausa vigías, prueba canales y pide diagnósticos |
| **Administrador** | Además configura canales, secretos, umbrales y usuarios |

Cada uno tendrá que cambiar su contraseña la primera vez que entre.

### Parar y arrancar

```bash
docker compose stop
docker compose start
```

`stop` no borra nada: la base, el historial, los usuarios y los secretos
viven en volúmenes y siguen ahí.

---

## Desarrollar sin Docker

Dos procesos. **Ninguno necesita una base de datos**: sin `DATABASE_URL`
arrancan con el driver simulado.

```bash
npm.cmd install && npm.cmd run dev           # frontend → :5173
cd api && npm.cmd install && npm.cmd run dev # backend  → :8787
```

> En Windows usa `npm.cmd`: PowerShell bloquea `npm.ps1` por política de
> ejecución y `npm` falla con `UnauthorizedAccess`.

El frontend llama a `/api` relativo; en desarrollo lo resuelve el proxy de
Vite y en producción nginx, así que no hay una URL distinta por ambiente.

```bash
npm.cmd run build     # build de producción en ./dist
npm.cmd run lint      # oxlint
cd api && npm.cmd test          # 49 pruebas del driver de Oracle y el latido
cd api && npm.cmd run test:auth # 76 comprobaciones de autenticación y roles
```

Requiere Node 20 o superior (probado con Node 24).

---

## Stack

| Pieza | Elección | Por qué |
|---|---|---|
| Framework | React 19 | Componentes funcionales y hooks |
| Build | Vite 8 | Arranque instantáneo y build estático trivial de contenerizar |
| Estilos | Tailwind CSS 4 | Tokens de diseño en `src/index.css`, cero CSS suelto |
| Iconos | lucide-react | Un solo set, trazo consistente, tree-shakeable |
| Gráficos | Recharts 3 | Declarativo y suficiente para series temporales |
| Backend | Fastify 5 | Sin framework de más; rutas, hooks y poco más |
| Historial | SQLite (`node:sqlite`) | Viene dentro de Node: ni servicio ni dependencia nueva |

---

## Backend (`./api`)

Fastify sobre Node. Guarda las credenciales, habla con la base de datos y es
el único que llama al modelo.

### Arranca sin nada configurado

| Falta | Qué hace |
|---|---|
| `DATABASE_URL` | Driver simulado: métricas, sesiones y consultas de mentira |
| `ANTHROPIC_API_KEY` | `/api/diagnose` responde en modo demo, pero la cadena entera (contexto → redacción → streaming) sí se ejecuta |

Los dos drivers cumplen el mismo contrato, así que el resto del backend no
sabe cuál está usando. Poner `DATABASE_URL` lo convierte en real sin tocar
una línea.

### Rutas

| Ruta | Qué hace |
|---|---|
| `GET /api/config` | Lo que el frontend puede saber. Ni un secreto |
| `GET /api/ping` | Sonda de vida para Docker. Pública, y no cuenta nada |
| `GET /api/health` | Estado del driver y si `pg_stat_statements` está instalada |
| `GET /api/metrics` | Serie de latencia y recursos. Admite `?range=15m\|1h\|6h\|24h\|7d\|30d` |
| `GET /api/sessions` | `pg_stat_activity` + `pg_blocking_pids()`, con la cadena de bloqueo resuelta |
| `GET /api/slow-queries` | `pg_stat_statements` ordenado por tiempo total |
| `GET /api/storage` | Tablespaces y objetos mayores |
| `GET /api/incidents` | Historial de incidentes, con duración y recuento |
| `GET /api/events` | Stream SSE de actividad, con latido |
| `POST /api/diagnose/preview` | Qué se enviaría al modelo, sin gastar un token |
| `POST /api/diagnose` | Diagnóstico con streaming |
| `POST /api/sessions/:pid/kill` | Cierra una sesión. Exige motivo |
| `POST /api/execute` | 501 a propósito (ver abajo) |
| `GET /api/audit` | Registro de lo que se hizo |
| `GET /api/agents` | Los cinco vigías, con lo que lleva encontrado cada uno |
| `POST /api/agents/:id/running` | Pausa o reactiva un vigía |
| `GET /api/notifications` | Canales, reglas, antirruido y umbrales. **Los secretos salen como booleanos** |
| `PUT /api/notifications/channels/:id` | Guarda un canal. Un secreto entra y no sale |
| `POST /api/notifications/channels/:id/test` | Envío de prueba **de verdad** por ese canal |
| `PUT /api/notifications/rules` | Matriz fuente × canal y severidad mínima |
| `PUT /api/notifications/noise` | Agrupación, silencio y horario nocturno |
| `GET /api/notifications/deliveries` | Qué salió, por dónde y qué pasó |
| `PUT /api/thresholds` | Los umbrales que usan los agentes para decidir |
| `POST /api/auth/login` | Entrar. Devuelve una cookie de sesión |
| `POST /api/auth/logout` | Salir. Revoca la sesión **en el servidor** |
| `GET /api/auth/session` | Quién eres. Sin sesión responde 200 con `authenticated: false` |
| `POST /api/auth/password` | Cambiar tu propia contraseña |
| `GET/POST /api/users` | Listar y crear usuarios |
| `PUT /api/users/:id` | Rol, nombre, habilitar o deshabilitar |
| `PUT /api/users/:id/password` | Restablecer la contraseña de otra persona |
| `DELETE /api/users/:id` | Borrar una cuenta |

Salvo las tres primeras, **todas exigen sesión**, y muchas un rol concreto.
Una ruta que no existe también responde 401 sin sesión: qué rutas hay es
información que no hace falta regalar.

Ninguna vista lee ya de `mockData` salvo la lista de conexiones: Overview,
Sesiones, Profiler, Almacenamiento, En vivo, **Agentes** y **Notificaciones**
vienen del backend.

### Cómo cargan los datos las vistas

Overview, Sesiones, Profiler y Almacenamiento leen del backend a través de
`useResource`, un hook pequeño sin dependencias que distingue tres momentos
que suelen confundirse:

| Momento | Qué se ve |
|---|---|
| Primera carga | Esqueleto con la altura real, para que no salte el layout |
| Refresco | **Lo anterior, algo apagado.** Nunca un esqueleto: parpadear la pantalla cada pocos segundos es peor que esperar |
| Error | Mensaje con reintento. Si había datos, se conservan y el aviso va encima |

El sondeo se detiene cuando la pestaña está oculta — nadie está mirando — y
se reanuda al volver.

Un 502, 503 o 504 los devuelve el proxy cuando no alcanza al backend, así que
se traducen a «Sin conexión con el backend» con la instrucción de cómo
levantarlo, en vez de enseñar el código.

Hay además una **barrera de errores** alrededor del contenido: si una vista
falla al dibujarse, el fallo queda ahí y la barra lateral, la barra superior
y el resto siguen en pie. Antes un `null` inesperado dejaba la pantalla en
blanco.

### Acceso, usuarios y roles

Usuarios locales, guardados en el propio backend. No hay SSO: si algún día
hace falta, se engancha en `api/src/lib/users.js` y `api/src/auth.js`, que
son los dos únicos sitios que saben de dónde sale una identidad. El resto
del código solo conoce `request.user` y su rol.

**Tres roles**, y el corte entre el segundo y el tercero es el que importa:

| Rol | Puede |
|---|---|
| **Visor** | Mirarlo todo: métricas, sesiones, consultas, almacenamiento, hallazgos de los agentes y el historial de entregas |
| **Operador** | Lo anterior, más actuar: cerrar sesiones, pausar vigías, probar canales y pedir diagnósticos a la IA |
| **Administrador** | Lo anterior, más configurar: canales y sus secretos, reglas, umbrales, auditoría y usuarios |

Quien está de guardia a las tres de la mañana necesita matar una
transacción colgada. Para eso no hace falta darle la contraseña del SMTP ni
la capacidad de crear cuentas, y por eso operador y administrador son roles
distintos y no grados del mismo.

El diagnóstico con IA pide rol de operador porque **cada llamada gasta
dinero**. No es una vista más: es un gasto.

#### El control está en el servidor

La interfaz esconde la pestaña de Notificaciones a un visor y apaga el
botón de pausar un vigía. Eso es **cortesía, no seguridad**: sirve para no
ofrecer puertas cerradas. La barrera de verdad es un hook en
`api/src/auth.js` que corre antes de cada ruta, y 72 comprobaciones
automatizadas que recorren los tres roles verificando exactamente eso:

```bash
cd api && npm run test:auth
```

Levanta un backend desechable con el driver simulado, en un directorio
temporal: no toca tu base ni la configuración que tengas guardada.

#### Primer arranque

Sin usuarios no se entra, así que el backend crea un administrador antes de
aceptar conexiones. La contraseña sale de `ADMIN_PASSWORD` o, si no está,
se genera al azar y se imprime **una sola vez** en el log:

```bash
docker compose logs api | grep -A4 "PRIMER ARRANQUE"
```

No hay ningún `admin/admin` por defecto en el código. Una contraseña
generada así hay que cambiarla al entrar, y no es una pantalla que se pueda
saltar cerrándola: el backend responde 403 a todo lo demás hasta que se
cambia.

#### Si te quedas fuera

Pasa, y pasa pronto: ese banner se imprime una vez y `docker compose up
--build` **recrea el contenedor**, así que su log se va con él. Para eso
está la salida de emergencia:

```bash
docker compose exec api npm run reset:admin
```

Imprime una contraseña nueva, obliga a cambiarla al entrar y, si la cuenta
estaba deshabilitada o sin rol de administrador, la devuelve a su sitio. Con
un nombre detrás (`-- jperez`) actúa sobre esa cuenta.

No es un agujero: para ejecutarlo hay que poder abrir una shell dentro del
contenedor, y quien puede eso ya tiene la máquina. Lo que evita es que
recuperar el acceso sea un procedimiento improvisado con un editor dentro
de un volumen.

Surte efecto **sin reiniciar el backend**, y eso costó un arreglo: el
servidor cargaba los usuarios una vez y se quedaba con ellos en memoria, así
que la herramienta escribía el archivo y el servidor seguía sin enterarse.
Ahora `users.js` compara la fecha del archivo en cada lectura y lo relee si
cambió por fuera.

#### Decisiones que conviene conocer

- **Contraseñas con scrypt**, que viene en Node — una dependencia menos que
  auditar justo donde se guardan credenciales. Es caro en CPU y en 32 MB de
  memoria por intento, que es lo que impide acelerar un ataque con una GPU.
  Los parámetros van dentro del hash, así que subirlos más adelante no
  invalida los antiguos.
- **Sesiones en memoria, token opaco**, no un JWT. Un JWT firmado sigue
  valiendo hasta que caduca aunque deshabilites la cuenta; para una
  herramienta que cierra sesiones de producción eso no sirve. El precio es
  que reiniciar el backend echa a todo el mundo, lo cual para un monitor
  interno es una propiedad y no un defecto.
- **Cookie `HttpOnly` + `SameSite=Strict`**: fuera del alcance de cualquier
  script de la página, y sin superficie de CSRF. Por eso `CORS_ORIGIN="*"`
  está prohibido en arranque: con credenciales, cualquier página de
  internet podría llamar al backend con la sesión de quien la visite.
- **El freno a la fuerza bruta cuenta dos veces con umbrales distintos**: 5
  fallos por usuario, 30 por IP. Si la IP fuera también 5, media oficina
  detrás del mismo NAT se queda fuera porque un compañero se equivocó con
  *otra* cuenta. Lo descubrió un test que esperaba que el administrador
  siguiera entrando.
- **Un usuario que no existe cuesta lo mismo que uno que sí**: se gasta el
  mismo scrypt a propósito. Sin eso, los tiempos de respuesta dibujan la
  lista de cuentas del sistema sin acertar ni una contraseña.
- **Cambiar un rol o deshabilitar una cuenta cierra sus sesiones al
  instante.** Un cambio que no surte efecto hasta que caduque la sesión no
  sirve justo el día que lo necesitas.
- **No se puede quedar sin administradores habilitados.** El backend lo
  rechaza con un 409. Sin esa barandilla, recuperar el acceso pasa por
  editar un JSON dentro del contenedor.

#### Fallos que encontraron las pruebas

Vale la pena dejarlos escritos porque todos parecían correctos leyendo el
código:

1. El hook salía antes de resolver la sesión en las rutas públicas. Parecía
   un atajo razonable. Dejaba a `/auth/session` contestando «no
   autenticado» a quien sí lo estaba — y, mucho peor, a `/auth/logout` sin
   el token que tenía que revocar: cerraba sesión solo de boquilla, borrando
   la cookie del navegador mientras el token seguía siendo válido durante
   horas. Lo que distingue a una ruta pública no es que no se mire quién
   llama, sino que no se le exija.
2. La escritura atómica (`tmp` + `rename`) fallaba con `EPERM` **en
   Windows**, donde OneDrive, el antivirus o el indexador tienen el archivo
   abierto un instante. En Linux nunca se vio. Ahora reintenta con espera
   creciente y, si aun así no puede, escribe directamente y lo dice en el
   log en vez de perder la configuración en silencio.
3. **El healthcheck de Docker dejaba el contenedor en `unhealthy` para
   siempre.** Apuntaba a `/api/health`, que pasó a exigir sesión; el
   orquestador no tiene credenciales ni debe tenerlas. Ahora hay
   `/api/ping`, público, que responde `{"ok":true}` y nada más —
   `/api/health`, que sí dice con qué motor habla, sigue protegido. Esto
   solo apareció al levantarlo en contenedor: en `npm run dev` no hay
   healthcheck que falle.
4. **La herramienta de recuperación no recuperaba nada** hasta reiniciar,
   por la caché de usuarios en memoria descrita arriba.

### Oracle, y por qué RAC lo cambia todo

El motor sale del **esquema de `DATABASE_URL`**, no de otra variable aparte:

```bash
DATABASE_URL='postgres://usuario:clave@host:5432/basedatos'
DATABASE_URL='oracle://sentinel_ro:clave@scan:1521/SERVICIO'
```

Una sola cosa que configurar, y ninguna forma de que dos variables se
contradigan. Los tres drivers —simulado, PostgreSQL y Oracle— cumplen el
mismo contrato, y por eso añadir Oracle no obligó a tocar ni los agentes, ni
las rutas, ni el histórico.

#### `gv$`, nunca `v$`

En un cluster, `v$session` solo enseña el nodo al que te conectaste.
Vigilar un RAC mirando un solo nodo es peor que no vigilarlo, porque la
pantalla dice «todo bien» con autoridad. Cada consulta lleva `inst_id`, y
`health()` enumera los nodos y avisa si alguno no está abierto.

#### Una sesión dejó de ser un número

En RAC un SID solo es único **dentro de su nodo**, así que el identificador
pasó a ser `instancia:sid:serial`. Eso obligó a separar tres cosas que antes
eran una:

| Campo | Para qué |
|---|---|
| `id` | Cadena opaca. Es con lo que se mata y con lo que se cruzan bloqueador y bloqueado |
| `label` | Cómo llamarlo en pantalla: `PID` en PostgreSQL, `SID` en Oracle |
| `pid` | El número que se enseña |
| `instance` | El nodo, o `null` fuera de RAC |

Sin esto, las alertas de Oracle hablarían de «PID 345» — un número que nadie
puede buscar, en un nodo que no se dice. La interfaz enseña el SID con un
distintivo del nodo al lado, y solo cuando hay más de uno.

Matar una sesión usa `ALTER SYSTEM KILL SESSION 'sid,serial,@inst'`. El
`@inst` no es opcional: sin él Oracle busca ese SID en el nodo al que estás
conectado y puede matar **otra sesión distinta** que tenga el mismo número
en otro nodo. Como `ALTER SYSTEM` no admite parámetros enlazados, los tres
trozos se validan como enteros antes de componer la sentencia; es la única
defensa que queda contra una inyección.

#### Nada que exija licencia

El driver **no consulta** `v$active_session_history` ni ninguna
`dba_hist_*`. Eso es Diagnostics Pack: se factura aparte y Oracle audita su
uso. Una herramienta de monitoreo que te genera una deuda de licencias sin
avisar no es una herramienta, es un problema.

El precio es concreto y se dice en voz alta en vez de disimularlo: no hay
percentiles, ni máximo por ejecución, ni histórico de crecimiento de
tablespaces. Esos campos van vacíos.

A cambio, Oracle da dos cosas que PostgreSQL no: la **CPU y la memoria del
host** (`gv$osstat`, `gv$sysmetric`), así que aquí no hace falta un
exportador del nodo; y una **latencia media que calcula el propio motor**
(`SQL Service Response Time`), sin tener que restar lecturas consecutivas
como hubo que hacer con `pg_stat_statements`.

#### Probarlo antes de confiar

**Este driver se escribió sin una instancia Oracle delante.** En vez de
entregarlo y esperar, trae consigo cómo comprobarse:

```bash
cd api
DATABASE_URL='oracle://sentinel_ro:clave@host:1521/SERVICIO' npm run probar:oracle
```

Ejecuta las trece consultas por separado y dice, una por una, si funciona,
si falta un GRANT —con el GRANT exacto que hay que pedirle al DBA— o si el
error es otro. Después llama a cada método del driver y enseña lo que
devuelve, para poder juzgar si los números tienen sentido. **No cierra
ninguna sesión**: un diagnóstico no mata nada en una base ajena.

Si falta un permiso en marcha, la consulta afectada se degrada y el resto
sigue funcionando; `health()` lo reporta en `missingGrants`.

#### Lo que sí se pudo probar sin Oracle

El driver está partido en dos: la mitad que habla con la base, y la mitad
que convierte filas en lo que pinta la interfaz. La segunda no necesita una
instancia, así que se prueba:

```bash
cd api && npm test
```

Son 35 pruebas sobre las funciones puras (`mapearSesiones`,
`mapearMetricas`, `mapearAlmacenamiento`, `partesDeId`…), con filas que
tienen la forma exacta que devuelven las vistas `gv$`. Esto **no valida el
SQL** —para eso hace falta la base— pero sí la mitad donde están los
errores más probables y los más molestos de depurar a distancia.

Lo que cubren, por si alguien duda de para qué sirven:

- Que dos sesiones con **el mismo SID en nodos distintos** no se confundan.
  Es la razón de ser del identificador compuesto, y sin la prueba es un
  fallo que solo aparece en producción, un martes, matando la sesión
  equivocada.
- Que la CPU se **promedie** entre nodos y no se sume: tres nodos al 60 %
  son un cluster al 60 %, no al 180 %.
- Que `partesDeId` rechace cualquier cosa que no sean tres enteros. Como
  `ALTER SYSTEM` no admite parámetros enlazados, esa validación es la única
  defensa contra una inyección, y la prueba le tira comillas, puntos y coma
  y comentarios SQL.
- Que un valor que el motor no da salga **vacío y no cero**: cero diría que
  la memoria no se usa, que la consulta respondió al instante, que el
  tablespace está libre.

Para que las pruebas no fueran un adorno, se comprobaron por mutación:
rompiendo el código a propósito —cruzar solo por SID, sumar la CPU, quitar
la validación, olvidar el `@inst`— y verificando que alguna falla. Las seis
mutaciones que se probaron las detecta la suite; la del cruce por SID
rompe cuatro pruebas a la vez.

### Nadie vigila al vigilante

Sentinel avisa de todo lo que le pasa a la base. De lo que no puede avisar
es de lo que le pase a él: si se cae, se cuelga o se apaga el servidor,
simplemente deja de hablar — y **la ausencia de alertas se parece
muchísimo a que todo va bien**. Se puede pasar un fin de semana tranquilo
mientras la base arde.

La solución no cabe aquí dentro, porque lo que falla es justamente esto.
Vive fuera: cada minuto el backend llama a un servicio externo, y es ese
servicio quien grita cuando las llamadas dejan de llegar.

```bash
HEARTBEAT_URL=https://hc-ping.com/tu-uuid
HEARTBEAT_SECONDS=60
```

Vale cualquiera que entienda un *ping* periódico: Healthchecks.io —que
tiene plan gratis y sobra—, Cronitor, o uno propio. En el servicio hay que
poner un periodo **mayor** que `HEARTBEAT_SECONDS`, para que un latido que
se retrasa un poco no dispare la alarma.

Sin la variable, el backend arranca igual pero lo dice en su log, porque
olvidarlo es fácil y caro.

#### Lo que distingue a un muerto de un zombi

Se informan tres situaciones, y la tercera es la que engaña:

| Lo que llega al vigilante | Qué significa |
|---|---|
| Latido normal | El bucle de monitoreo gira |
| Latido a `/fail` | El proceso vive pero el bucle se paró |
| Nada | El proceso murió, se colgó, o cayó el servidor |

La de en medio es la importante. Un proceso vivo con el temporizador muerto
responde a `/api/ping`, sale «healthy» en `docker ps`, y no está vigilando
nada. Por eso el latido no mira si el proceso respira: mira si el
muestreador **siguió intentándolo**.

Y de ahí sale una distinción que costó pensarla. Que la base esté caída
**no** apaga el latido: eso es un incidente que Sentinel sabe avisar por sus
canales normales, y tirar además la alarma externa duplicaría el aviso y
haría dudar de cuál de los dos es el problema. Por eso se mira el último
*intento* de muestreo y no la última *muestra*: con la base caída los
intentos siguen, y lo que se queda viejo es la muestra.

Cada latido lleva un cuerpo JSON con el estado, cuántos agentes vigilan y
el error de los que fallen. Healthchecks lo guarda, así que cuando salte la
alarma lo último que se supo está ahí sin tener que entrar al servidor
caído a leer logs.

En **Configuración** hay una tarjeta que dice si está puesto o no. Lo que no
enseña es el estado del latido: si Sentinel está caído tampoco podrías abrir
esa pantalla, así que esa información solo sirve fuera.

### El histórico

Las métricas, los incidentes y las entregas se guardan en **SQLite**, en un
archivo del mismo volumen que la auditoría. Dos razones para no usar
PostgreSQL: el backend se conecta a la base monitoreada con un usuario de
**solo lectura** —escribir ahí sería ensuciar justo lo que medimos— y un
archivo no añade un servicio más que levantar, vigilar y respaldar aparte.
`node:sqlite` viene dentro de Node, así que no entra ninguna dependencia
nueva ni compilación nativa en la imagen.

#### El muestreo dejó de depender del navegador

Antes la serie la construía `driver.metrics()` como efecto de lado de cada
petición: **el navegador marcaba el ritmo**. Cerrar la pestaña cortaba la
serie, y con dos consumidores a la vez —la interfaz y el vigía de
rendimiento— los deltas de `pg_stat_statements` se repartían entre ambos y
cada uno se quedaba con la mitad de la verdad.

Ahora hay un solo muestreador en el backend, a cadencia fija
(`SAMPLE_SECONDS`, 15 s por defecto), y es el único que llama al driver. La
interfaz y los agentes leen lo que ese dejó.

El efecto visible: **el selector de rango de la cabecera por fin hace
algo**. A «24 h» se piden 24 horas de verdad, aunque el backend lleve diez
minutos en pie.

#### Los hallazgos son incidentes, no líneas de registro

Un hallazgo no se guarda cada vez que se ve. Se abre la primera vez, se
actualiza mientras siga ahí, y se cierra cuando deja de aparecer. Así
«la tabla orders se bloqueó 14 veces este mes, la peor durante 23 minutos»
es una consulta y no un ejercicio de arqueología sobre un log.

Tres detalles que hacen que eso funcione:

- **Un índice único parcial** (`ON incidentes(clave) WHERE cerrado IS NULL`)
  garantiza como mucho un incidente vivo por problema. Que lo imponga la
  base, no la disciplina de quien escriba el siguiente `INSERT`.
- **Solo se escribe si la pasada del agente fue bien.** Si el agente falló,
  cerrar sus incidentes afirmaría que se arreglaron, y lo único que sabemos
  es que no pudimos mirar.
- **El cierre va acotado por agente.** Sin eso, la pasada de un vigía
  cerraría los incidentes de los otros cuatro.

Pausar un agente **no** cierra sus incidentes: dejamos de mirar, el problema
no se resolvió.

#### Agregación honesta

Veinticuatro horas a 15 segundos son 5.760 puntos, y una gráfica tiene 700
píxeles. La serie se agrupa en cubos y se promedia — salvo el pico, que se
queda con el máximo, porque promediar un pico lo borra y el pico es justo lo
que se mira. Un cubo entero sin tráfico sigue dando `null`, no cero.

La interfaz lo dice: bajo el título de la gráfica aparece «media por 6 min»
cuando los puntos dejan de ser lecturas instantáneas. Un punto de seis
minutos leído como si fuera instantáneo es una conclusión equivocada
esperando a pasar.

#### Retención y respaldo

La purga diaria borra muestras de más de `HISTORY_DAYS` (30) e incidentes y
entregas de más de `HISTORY_INCIDENT_DAYS` (180). Treinta días a 15 segundos
son unas 172.000 filas: nada para SQLite.

Al apagar, el backend vuelca el WAL al archivo principal
(`PRAGMA wal_checkpoint(TRUNCATE)`). Sin eso, copiar `historia.db` sin sus
`-wal` y `-shm` se lleva una base incompleta — y «respaldar el volumen» es
exactamente lo que alguien va a hacer.

### Los agentes corren en el backend

Cinco vigías con su propia cadencia — bloqueos cada 10 s, rendimiento cada
15 s, disponibilidad cada 20 s, consultas cada minuto, almacenamiento cada
cinco. Corren en el proceso del servidor, **no en la pestaña**: cerrar el
navegador no deja la base sin vigilancia, que es justo lo que se espera de
algo que manda alertas de madrugada.

El `id` de un hallazgo identifica **el problema, no la ocurrencia**: el mismo
bloqueo detectado diez veces seguidas lleva el mismo id, y de eso dependen la
agrupación y el silencio posterior.

Tres decisiones que vinieron de verlo fallar:

- **Se reporta por bloqueador, no por bloqueado.** Una transacción huérfana
  que frena a seis sesiones es un problema, no seis.
- **La tabla bloqueada sale de los locks concedidos.** En una espera de fila
  el lock *no concedido* es sobre el `transactionid`, que no lleva relación
  asociada; la tabla aparece en el lock de tipo `tuple` y en los de relación
  ya concedidos del mismo backend. Buscarla en el lock en espera devolvía
  siempre «desconocida».
- **Un agente que falla no se calla.** Su error se muestra en su tarjeta,
  porque «sin hallazgos» y «no pude mirar» no significan lo mismo, y
  confundirlos da falsa tranquilidad.

Una pasada que tarda más que la cadencia del agente no se solapa con la
siguiente: el tick se salta. Sin esa guardia, un canal lento hacía salir el
mismo hallazgo dos veces.

### Las horas las formatea el navegador

El backend manda **siempre ISO con zona**. Si formateara él, un contenedor en
UTC y un navegador en Santiago mostrarían la misma marca con tres horas de
diferencia — y llegó a pasar: en la misma tarjeta, «última pasada 22:33»
junto a un hallazgo fechado «01:33».

### La redacción vive aquí, y es el motivo

Enviar texto de consultas de producción a un tercero significa enviar datos de
clientes dentro de los literales. Antes de que nada salga, el backend los tapa:

```sql
-- lo que el DBA ve                        -- lo que sale hacia el modelo
WHERE email = 'maria@cliente.cl'           WHERE email = '•••'
  AND tenant_id = 88213                      AND tenant_id = •••
  AND qty = 1                                AND qty = 1
```

Los números cortos se respetan: casi siempre son `LIMIT`, `OFFSET` o
intervalos, y ayudan a entender la consulta.

Esto corre en el servidor **a propósito**. La interfaz deja editar el prompt;
si el filtro viviera en el navegador, bastaría con editarlo para saltárselo.
El texto editado viaja, pero pasa por el mismo filtro.

`AI_EXCLUDED_OBJECTS` añade objetos que no se envían nunca (`auth.*`,
`billing.cards`). Si el contexto los toca, la petición se rechaza con 422 en
lugar de enviarse recortada.

### Permisos de escritura, apagados por defecto

`ALLOW_KILL_SESSION` y `ALLOW_EXECUTE_SCRIPT` empiezan en `false`. Encenderlos
es decisión del operador, no de quien despliega. Cerrar una sesión **exige un
motivo** que queda en la auditoría: una acción destructiva sin motivo
registrado no sirve de nada cuando alguien la revise después.

`POST /api/execute` devuelve **501 a propósito**. Ejecutar SQL que propone un
modelo necesita lista blanca de sentencias, aprobación humana y transacción
con rollback. Un 501 honesto es mejor que una puerta abierta.

### Lo que PostgreSQL no puede decir

El driver real no inventa números:

- **p95 de consultas:** `pg_stat_statements` guarda media, máximo y
  desviación, no percentiles. Se devuelve `maxMs` real y `p95Ms: null`.
- **Tamaño total de un tablespace:** es del sistema de archivos, no del motor.
  Se devuelve lo usado y `totalGB: null`.
- **CPU y memoria del host:** no las sirve el motor. Hacen falta del exportador
  del nodo.
- **Bloat:** aproximado desde `n_dead_tup`; el real exige `pgstattuple`.

---

## Correrlo en Docker

Tres servicios, un solo comando. Antes, las credenciales:

```bash
cp .env.example .env
```

Edita `.env` y pon `POSTGRES_PASSWORD` y `SENTINEL_RO_PASSWORD` — son las dos
obligatorias. Si no están, el compose falla con un mensaje que lo dice.

```bash
docker compose up --build
```

Queda en <http://localhost:8080>.

| Servicio | Qué es | Puerto |
|---|---|---|
| `web` | nginx con los estáticos, proxy de `/api` | 8080 |
| `api` | Fastify. Guarda credenciales, consulta la base, llama al modelo | interno |
| `db` | PostgreSQL 16 con `pg_stat_statements` y datos de demostración | 5432 |

La primera vez tarda: el init crea el esquema e inserta 300.000 eventos para
que el dashboard tenga algo real que enseñar. Los scripts de `db/init/`
corren **una sola vez**, con el volumen vacío. Para rehacerla:

```bash
docker compose down -v
```

### Dos detalles que cuestan una tarde si se pasan por alto

**El healthcheck de la base fuerza TCP** (`pg_isready -h 127.0.0.1`). Durante
la inicialización Postgres ya responde por socket Unix pero todavía no por
TCP; sin forzarlo, la sonda daría «sana» a mitad del init y la API arrancaría
contra una base sin esquema ni rol. Por eso `api` espera
`condition: service_healthy` y no `service_started`.

**`pg_stat_statements` se precarga, no se activa en caliente.** Va en
`shared_preload_libraries` dentro del `command` del servicio.

### Lo que solo apareció al ejecutarlo de verdad

El stack estaba validado estáticamente y aun así la primera ejecución real
sacó cinco fallos. Quedan documentados porque son trampas repetibles:

**1. Un `#` dentro de un bloque plegado de YAML no es un comentario.** En
`command: >` todo es texto literal, así que los comentarios se colaban como
argumentos y Postgres moría con `invalid argument: "#"`. Van fuera del bloque.

**2. `pg_stat_statements.track=all` registra las comprobaciones internas de
clave foránea.** Eran 360.000 llamadas y el 57 % del tiempo total: el
Profiler señalaba ruido del motor en vez de consultas de la aplicación. Con
`track=top` desaparecen.

**3. Con `track=top`, lo que ocurre dentro de un bloque `DO $$` no se
registra** — es anidado, no de nivel superior. El tráfico de demostración se
volvía invisible. Por eso el init lo genera como sentencias sueltas.

**4. La herramienta se listaba a sí misma como principal ofensora.** Sus
consultas de introspección corren como el usuario de monitoreo, así que se
excluyen por `userid`, no adivinando por el texto de la consulta.

**5. Graficar la media de `pg_stat_statements` da una línea plana.** Esa
media es acumulada desde el último reset y apenas se mueve: 18 muestras
seguidas daban exactamente 342 ms. Lo que sirve es la **diferencia entre dos
lecturas** — tiempo gastado dividido por llamadas hechas en ese intervalo. Si
no hubo tráfico, el punto va en `null` y no en cero: cero diría «respondió al
instante», que es falso.

Hubo un sexto, de interfaz: el driver real devuelve `p95` nulo siempre, y el
gráfico dibujaba igual esa serie con una leyenda «p95 —» junto a una línea
invisible. Ahora una serie con todos los valores nulos no se dibuja.

### El backend se conecta como `sentinel_ro`

No como superusuario. Ese rol lo crea `db/init/02-readonly-role.sh` con
`pg_monitor` y nada más: puede leer estadísticas y no puede leer una sola
fila de datos de cliente. Es exactamente el usuario que describe el modal de
«Permisos necesarios» de la interfaz, así que el stack local demuestra el
mismo montaje que se pediría en producción.

### Qué trae la base de demostración

20.000 clientes, 120.000 pedidos, 300.000 eventos — y **le faltan índices a
propósito**: no hay índice sobre `orders.created_at` ni GIN sobre el JSONB de
`events`. Son los dos problemas que el Profiler debe detectar. Una base de
demostración perfectamente indexada no demuestra nada.

Sin `docker compose`:

```bash
docker build -t sentinel-db-web .
docker run --rm -p 8080:80 sentinel-db-web
```

### Un detalle de Vite

Las variables `VITE_*` se **congelan en tiempo de build**, no de arranque. Por
eso `VITE_AI_ENDPOINT` es un `ARG` del `Dockerfile` y no una variable de
entorno del contenedor. El compose lo fija en `/api/diagnose` y nginx hace el
resto, así que la misma imagen sirve en cualquier ambiente sin recompilar.

---

## Desplegarlo en un servidor

`docker-compose.yml` es para desarrollo: trae una base de demostración y
publica todo en el host. Para que lo use gente, hay otro:

```bash
docker compose -f docker-compose.prod.yml up -d
```

Tres diferencias, y las tres a propósito:

- **No hay base de demostración.** Se vigila una base que ya existe, con
  `DATABASE_URL`. Arrastrar el Postgres de juguete a producción sería dejar
  un servicio que nadie usa y que alguien acabará confundiendo con la real.
- **Caddy delante**, resolviendo el certificado solo.
- **Solo el 80 y el 443 escuchan en el host.** Ni el backend ni la base
  están publicados: lo que no se publica no se alcanza desde fuera, y esa
  defensa no depende de acordarse del cortafuegos.

Si tu servidor es **Proxmox**, hay una guía aparte con los comandos
concretos de `qm`, el tamaño de la VM medido sobre el stack real, y los dos
tipos de respaldo que hacen falta: [docs/proxmox.md](docs/proxmox.md).

Y si la red **no tiene salida a internet** —el caso normal en una empresa—,
esa misma guía tiene la sección «Sin salida a internet»: qué deja de
funcionar, cómo llevarse las imágenes ya construidas con
`./scripts/empaquetar-offline.sh`, y qué hacer con el latido cuando
healthchecks.io queda fuera de alcance.

### El procedimiento

```bash
# 1 · En el servidor
git clone <tu-repo> /opt/sentinel && cd /opt/sentinel
cp .env.prod.example .env
chmod 600 .env        # lleva contraseñas

# 2 · Rellena .env: SENTINEL_DOMAIN y DATABASE_URL como mínimo
nano .env

# 3 · Arranca
docker compose -f docker-compose.prod.yml up -d

# 4 · Saca la contraseña del primer administrador
docker compose -f docker-compose.prod.yml logs api | grep -A4 "PRIMER ARRANQUE"
```

Y entra en `https://tu-dominio`. Te pedirá cambiar esa contraseña antes de
dejarte hacer nada.

Que vuelva solo tras un corte de luz ya está resuelto: los servicios llevan
`restart: unless-stopped`, así que en Linux basta con que el demonio arranque
al encender (`systemctl enable docker`).

### El certificado

Con un dominio que resuelve desde internet, Caddy pide el certificado a
Let's Encrypt sin que hagas nada. Necesita el **puerto 80 abierto desde
fuera**: por ahí se valida.

Si es un nombre interno que Let's Encrypt no puede alcanzar, descomenta
`tls internal` en el `Caddyfile`. Caddy emitirá con su propia CA, y los
navegadores avisarán hasta que instales esa CA en los equipos:

```bash
docker compose -f docker-compose.prod.yml cp \
  caddy:/data/caddy/pki/authorities/local/root.crt .
```

El volumen `caddy_data` guarda los certificados y **tiene que persistir**:
Let's Encrypt limita cuántas veces puedes pedir el mismo, y sin ese volumen
cada redespliegue gasta uno de esos intentos.

### Respaldo

Lo único irreemplazable es el volumen `datos`: usuarios, secretos de los
canales, auditoría e histórico. Las imágenes se reconstruyen y la base
vigilada no es nuestra, pero esto si se pierde, se perdió.

```bash
./scripts/respaldo.sh /var/backups/sentinel
```

Guarda las últimas 30 copias y borra el resto — un respaldo que llena el
disco deja de ser un respaldo y pasa a ser una caída. Para dejarlo diario,
en el crontab del servidor:

```
17 3 * * *  cd /opt/sentinel && ./scripts/respaldo.sh /var/backups/sentinel
```

### Lo que se comprobó antes de escribir esto

El stack de producción se levantó en local con TLS y se verificó:

| Comprobación | Resultado |
|---|---|
| HTTPS sirve la aplicación | 200 |
| HTTP redirige a HTTPS | 308 |
| El puerto del backend no responde desde el host | sin respuesta |
| La cookie de sesión sale con `Secure` | sí |
| Un `X-Forwarded-For` falso no engaña a la auditoría | se ignora |
| El SSE de la vista En vivo no se queda en el buffer | eventos al instante |

Las dos últimas no son evidentes y costaron una línea cada una. nginx usa
`$proxy_add_x_forwarded_for`, que **concatena** lo que llegue: sin que Caddy
sobrescriba esa cabecera, un cliente podría poner la IP que quisiera y
quedaría la primera de la lista — ensuciando la auditoría y saltándose el
freno por IP. Y sin `flush_interval -1`, Caddy acumula la respuesta antes de
reenviarla, que rompe las dos cosas que van en streaming: la vista En vivo y
el diagnóstico del modelo.

### Por qué no Windows

Docker Desktop necesita una sesión de usuario iniciada. Un bloqueo de
pantalla, una actualización o alguien que cierra sesión dejan el monitoreo
caído **en silencio**, y la ausencia de alertas se parece mucho a que todo
va bien. Para algo que debe avisar de madrugada, eso lo descalifica. Una VM
Linux pequeña —2 vCPU y 2 GB sobran apuntando a una base externa— no tiene
ese problema.

---

## Arquitectura recomendada

Está construida. El frontend por sí solo **no puede** hacer el trabajo real,
por dos razones que no tienen vuelta:

1. Un navegador no habla el protocolo nativo de PostgreSQL ni de MySQL.
2. Una API key de LLM dentro del bundle es pública: cualquiera la extrae del
   JavaScript servido.

Las dos cosas se resuelven con el mismo componente: un backend propio.

```
                    ┌──────────────────────────┐
   navegador ─────► │  web  (nginx + estáticos)│
                    └───────────┬──────────────┘
                                │  /api/*  (proxy)
                    ┌───────────▼──────────────┐
                    │  api  (Node / Fastify)   │
                    │  · guarda credenciales   │
                    │  · consulta pg_stat_*    │
                    │  · llama al LLM          │
                    └─────┬───────────────┬────┘
                          │               │
              ┌───────────▼───┐   ┌───────▼─────────┐
              │ base de datos │   │  API del LLM    │
              │  monitoreada  │   │  (Anthropic)    │
              └───────────────┘   └─────────────────┘
```

Tres contenedores, un solo `docker compose up`. Los servicios `web` y `api`
están activos en el `docker-compose.yml`; `db` queda comentado para quien
quiera una base de prueba local.

### Qué expone el backend

La tabla completa está en la sección **Backend** de arriba.

El frontend ya está preparado para los dos últimos: `src/lib/aiClient.js`
detecta `VITE_AI_ENDPOINT`, hace el `POST` y consume la respuesta en streaming
token a token. Sin esa variable entra en modo demo automáticamente.

### Dónde desplegarlo

| Escenario | Opción |
|---|---|
| Tu PC, desarrollo | `npm run dev` |
| Tu PC, como la verá el usuario | `docker compose up` |
| Un servidor del equipo | El mismo compose + Caddy o Traefik delante para HTTPS |
| Kubernetes | La misma imagen; `web` como Deployment + Service, `api` aparte |
| Solo el frontend, sin servidor | `npm run build` y subir `./dist` a cualquier CDN |

La imagen de `web` es estática y sin estado: escala horizontalmente sin
configuración adicional.

---

## Vistas

| Vista | Qué hace |
|---|---|
| **Overview** | Retícula bento: KPIs, latencia, recursos y los últimos hallazgos de los agentes |
| **En vivo** | Stream SSE desde el backend. Se abre al entrar y **se cierra al salir** |
| **Sesiones** | Matriz de sesiones con la cadena de bloqueo, análisis con IA y cierre de sesión |
| **Query Profiler** | Top ofensoras + buscador de consultas por forma |
| **Almacenamiento** | Volúmenes, tablespaces, **FRA** (Oracle) y crecimiento a 30 días |
| **Agentes** | Cuatro vigías especializados, cada uno con sus hallazgos |
| **Notificaciones** | Canales de salida, reglas de disparo y control de ruido |
| **Configuración** | Conexión, motor de IA y los cinco umbrales de alerta |

### Umbrales

Cinco, y son **una sola fuente**: CPU, latencia p50, espera de lock,
ocupación de tablespaces y volúmenes, y **Fast Recovery Area**. Configuración
los edita y Almacenamiento los aplica — las barras de capacidad llevan una
marca vertical en el umbral, para que el color tenga contra qué compararse.

Viven en el backend, no en la pantalla. Son los mismos que usan los agentes
para decidir qué es un hallazgo: si vivieran solo en el navegador, mover un
deslizador no cambiaría nada de lo que vigila el servidor. Se guardan solos,
sin botón, en cuanto sueltas el deslizador.

El de la FRA es más bajo que el resto a propósito (75 % por defecto): cuando
la FRA se llena, Oracle deja de archivar redo y la base se detiene.

Un umbral marca «atención»; diez puntos por encima, «crítico»; diez por
debajo, «degradado».

### Notificaciones

Tres cosas distintas, y conviene no mezclarlas:

**Canales** — SMTP, Google Chat, Telegram, SMS (Twilio/MessageBird/HTTP propio)
y un webhook genérico para PagerDuty, Opsgenie o Slack. Cada uno con su
interruptor, sus campos y un botón de **envío de prueba**. Cada canal trae las
notas que ahorran media hora de prueba y error: que Google Chat lleva la clave
dentro de la propia URL (así que la URL entera es un secreto), que Telegram
devuelve 403 si no añades el bot al grupo primero, que el puerto 25 está
bloqueado en casi todas las nubes.

**Reglas de disparo** — una matriz de fuente × canal, con la severidad mínima
por fuente. Las casillas de un canal apagado quedan deshabilitadas pero la
regla se conserva.

**Control de ruido** — agrupación por ventana, silencio tras notificar,
escalado a SMS si nadie reconoce una alerta crítica, y horario nocturno. Sin
esto, un incidente largo genera cuarenta avisos y la gente deja de leerlos.

Debajo, el registro de entregas: qué salió, por dónde, cuánto tardó y qué
falló.

Todo esto se guarda en `data/config.json` dentro del volumen, con escritura
atómica (`tmp` + `rename`, modo 0600): un corte a mitad de escritura dejaría
la configuración —y con ella los secretos— truncada. El formulario no tiene
botón de «Guardar»: los interruptores y las casillas guardan al instante, y
lo que se escribe o se arrastra espera a que pares. Un indicador dice
«Guardando», «Guardado» o por qué falló.

**El envío de prueba envía de verdad.** Un «parece correcto» sin tráfico real
no prueba nada: el detalle que devuelve es el del canal (`535` de un SMTP,
`ECONNREFUSED` de un webhook), porque «falló» a secas no dice qué arreglar.
Node esconde la causa de red dentro de `err.cause`, así que se extrae a mano.

**Reintentos, pero no para todo.** Una alerta que falla por corte de red, DNS,
5xx o 429 se reintenta tres veces (1 s, 5 s, 25 s). Un 401 o un 404 no: van a
fallar igual dentro de medio minuto, y mientras tanto la alerta no sale por
los demás canales. **El envío de prueba tampoco se reintenta**, porque hay
alguien delante de la pantalla esperando el error ya.

#### Los secretos no vuelven al navegador

Contraseñas SMTP, tokens de bot y cabeceras de autorización se guardan en el
backend. La UI solo sabe **si están configurados**, nunca su valor: el campo
muestra «Configurado» con la opción de reemplazar o borrar. Es el mismo
criterio que con la API key del LLM.

### Multi-motor

El selector de conexión de la barra lateral cambia el motor activo, y las
vistas se adaptan: la FRA y los diskgroups de ASM solo aparecen en Oracle; los
tablespaces y el WAL, en PostgreSQL.

El botón **«Permisos necesarios»** abre el script de creación del usuario de
solo lectura y la lista de vistas que la herramienta consulta, para
**PostgreSQL, Oracle, MySQL/MariaDB y SQL Server**. Los permisos de escritura
(cerrar sesiones) van en una sección aparte, porque son los que un DBA puede
negarte.

### Buscador de consultas

Pegas la consulta del desarrollador y busca las parecidas en ejecución y en el
histórico. La comparación es **por forma, no por texto**: se quitan literales,
parámetros, comentarios y espaciado, y se compara el patrón normalizado. Dos
consultas "iguales" casi nunca coinciden carácter a carácter, así que buscar
por texto no serviría de nada.

Cada resultado muestra su veredicto (rinde bien / aceptable / rinde mal) con
llamadas, media, p95 y filas escaneadas.

---

## Estructura

```
src/
├── App.jsx                  Layout de 3 zonas, navegación y estado compartido
├── index.css                Tokens de diseño y capas (chrome, card, botón)
├── components/
│   ├── Sidebar.jsx          Navegación agrupada + selector de conexión
│   ├── TopBar.jsx           Título, rango de tiempo, toggle del panel IA
│   ├── AIPanel.jsx          Panel derecho: prompt editable + resultado
│   ├── AccessRequirements.jsx  Permisos por motor
│   ├── Markdown.jsx         Render del Markdown del LLM: tablas, listas, SQL
│   ├── charts.jsx           Serie temporal (Recharts)
│   └── ui.jsx               Card, Button, Modal, StatusPill, Sparkline…
├── views/
│   ├── Overview.jsx         Bento de KPIs, gráficos y hallazgos
│   ├── Live.jsx             Stream en vivo
│   ├── Sessions.jsx         Sesiones, bloqueos y cierre
│   ├── QueryProfiler.jsx    Top ofensoras + buscador
│   ├── Storage.jsx          Volúmenes, tablespaces, FRA
│   ├── Agents.jsx           Agentes de vigilancia
│   ├── Notifications.jsx    Canales, reglas y control de ruido
│   └── Settings.jsx         Conexión, IA y umbrales
├── data/mockData.js         Datos simulados deterministas
└── lib/
    ├── aiClient.js          Prompts + llamada al LLM (real o simulada)
    ├── accessRequirements.js  GRANTs y vistas por motor
    ├── notificationChannels.js  Canales, campos y fuentes de alerta
    ├── thresholds.js         Umbrales compartidos y su nivel de estado
    ├── querySearch.js       Normalización y similitud de consultas
    ├── sessionState.js      Estado derivado de las sesiones
    └── theme.js             Tokens que consumen los gráficos
```

---

## Decisiones de diseño que conviene conocer

**El sistema visual sale de la skill de UI/UX, no del gusto.** El estilo
elegido es *Modern Dark*, que esa base de conocimiento recomienda para
herramientas de desarrollo y dashboards operativos. De ahí vienen: nada de
negro puro (`#050506` de base — el negro absoluto produce *smear* en OLED y
aplana la jerarquía), radio de 16 px, curva única `cubic-bezier(0.16,1,0.3,1)`,
respuesta de pulsado a 0.97, halo tenue bajo el botón primario y luz ambiental
animada muy lenta de fondo.

**Fira Sans + Fira Code**, el emparejamiento que la misma skill propone para
dashboards y analítica. Fira Code queda reservada a código y a las etiquetas
técnicas en versalitas; el texto corrido va en Fira Sans, porque una
monoespaciada en títulos largos cuesta lectura. Carga con `display=swap` y
el stack del sistema detrás, así que sin red la maqueta no se rompe.

**El acento de marca dejó de ser un color de serie.** Antes el azul del acento
era exactamente el mismo `#3987e5` de la serie 1, lo que mezcla identidad de
marca con identidad de dato. Ahora el acento es indigo `#5e6ad2` y las series
quedan intactas. Medido: el indigo sólido da 4.10:1 sobre la tarjeta — vale
para iconos y rellenos (≥3) pero **no para texto**, así que el texto con acento
usa `#8b95e8` (6.94:1).

**Profundidad en el marco, nunca sobre los datos.** El sidebar, la barra
superior y el panel de IA llevan cristal esmerilado; las tarjetas con tablas y
cifras quedan opacas, con borde de 1 px, un brillo interior arriba y una sombra
suave. Desenfocar detrás de una tabla de números cuesta legibilidad y no aporta
nada. Hay además una luz ambiental de fondo que le da al cristal algo que
refractar.

**Dos gráficos en vez de uno con doble eje.** El brief pedía un gráfico con
latencia y CPU juntas. Milisegundos y porcentaje no comparten escala: ponerlos
en un mismo plot con dos ejes Y inventa una correlación que no existe en los
datos. Están como dos gráficos alineados que comparten el eje de tiempo y la
banda roja del incidente.

**La paleta está validada para daltonismo.** Las series mantienen una separación
CVD ΔE ≥ 8 sobre el fondo oscuro, y los colores de estado nunca van solos:
siempre llevan icono y texto.

**El color sigue a la entidad, no al orden.** Filtrar la tabla no repinta las
series que quedan.

**Confirmación antes de ejecutar.** «Aplicar script» abre un diálogo que muestra
el SQL exacto y la instancia destino antes de hacer nada.

**La API key nunca llega al navegador.** La vista de Configuración lo dice de
forma explícita y el campo correspondiente no existe en el cliente.

**Notificaciones vive aparte de Configuración, pero con puente.** Son varias
pantallas, así que tiene su propia sección en el menú. Configuración lleva una
tarjeta que enlaza a ella, porque sin eso nadie la encuentra: los umbrales
deciden *cuándo* hay alerta y las notificaciones *por dónde* sale, y buscar lo
segundo en la pantalla de lo primero es lo natural.

**Barra lateral como cajón bajo 1024 px.** A 375 px la barra fija dejaba
135 px de contenido: inusable. Ahora por debajo de `lg` se esconde y se abre
desde un botón en la barra superior, con velo y cierre por Escape o por toque
fuera. El panel de IA hace lo mismo: a partir de `lg` empuja el contenido,
por debajo flota encima. Un detalle que costó encontrar: un panel de cristal
flotando sobre un velo oscuro **desaparece**, así que en modo flotante la
superficie pasa a opaca.

**El stream en vivo muere con su vista, y eso se comprueba en el servidor.**
La vista En vivo consume `GET /api/events` por SSE. Pausar no silencia el
stream: **cierra la conexión**. Un stream que sigue llegando mientras nadie
lo mira gasta conexión en el navegador y consultas en la base.

El log del backend lo confirma — `SSE cerrado por el cliente` aparece tanto
al pausar como al cambiar de vista. Se usa `EventSource` y no `fetch` con
lector porque reconecta solo, que es lo que hace falta en una pantalla que
alguien deja abierta toda la tarde; la interfaz distingue *conectando*,
*en vivo*, *reconectando* y *pausado*.

---

## Accesibilidad, medida

Nada de esto se estimó a ojo:

- **Contraste**: se recorre el DOM pintado comparando cada texto con su fondo
  real. Cero fallos frente a WCAG AA (4.5:1 normal, 3:1 grande).
- **Paleta de series**: validada para daltonismo sobre la superficie actual
  (`#0e0e11`). Todas las comprobaciones pasan — banda de luminosidad, suelo de
  croma, separación CVD ΔE ≥ 8 entre adyacentes y contraste ≥ 3:1.
- **Anchos**: 375, 768 y escritorio, sin desbordamiento horizontal en ninguno.
- **Objetivos táctiles**: ningún botón por debajo de 24 px.
- **`prefers-reduced-motion`**: congela la luz ambiental, las entradas del
  feed y la respuesta de pulsado.

Las etiquetas técnicas van a 10,5 px a propósito: es una herramienta densa de
escritorio, en la línea de Grafana o Datadog. Pasan contraste de sobra.

## Notas técnicas

**`<Bar>` de Recharts 3.10 no renderiza rectángulos** en esta configuración:
el `<g class="recharts-bar-rectangles">` sale vacío aunque los ejes sí se
calculen con los datos. Se probó sin `radius`, sin `allowDecimals` y con
`barSize` explícito, sin resultado. El caudal de la vista En vivo usa un
gráfico de área, que además encaja mejor con una ventana móvil. Si más
adelante hace falta un gráfico de barras, habrá que investigarlo o fijar otra
versión.

---

## Lo que falta para que sea un producto

Ordenado por lo que impide usarlo, no por lo que costaría arreglar.

### Bloqueante: el driver de Oracle no se ha probado contra Oracle

`api/src/drivers/oracle.js` está escrito y cumple el contrato, pero **nunca
ha hablado con una instancia real**. Se verificó lo que se podía sin una:
que el módulo carga, que `oracledb` funciona en modo thin sobre Alpine, que
el parseo de la URL y la validación del identificador de sesión hacen lo
suyo, y que PostgreSQL no se rompió con el cambio de identidad.

La lógica de mapeo sí está probada (`cd api && npm test`, 35 pruebas
verificadas por mutación), así que lo que queda por descubrir es el SQL y
los permisos, no los errores de conversión.

Lo que falta es ejecutar `npm run probar:oracle` contra la instancia de
verdad y corregir lo que salga. Sospechas razonables de dónde puede fallar:

- `FETCH FIRST` exige 12c o superior. En 11g habría que volver a `rownum`.
- En multitenant, `dba_objects` y `dba_segments` ven solo el PDB actual; si
  el usuario se creó en el CDB con `C##`, quizá haya que usar `cdb_*`.
- `FREE_MEMORY_BYTES` de `gv$osstat` no existe en todas las plataformas: en
  ese caso la memoria saldrá vacía, que es lo correcto, pero conviene
  confirmarlo.
- Los nombres de métrica de `gv$sysmetric` son estables entre versiones,
  pero si alguno no aparece, la latencia o la CPU saldrían vacías sin dar
  error.

### Falta ponerlo en un servidor

El despliegue con TLS **ya está hecho y probado**: `docker-compose.prod.yml`
con Caddy delante, verificado en local (ver «Desplegarlo en un servidor»).
Lo que falta no es código, es la máquina: una VM Linux donde ponerlo y un
nombre de dominio que apunte a ella.

Mientras siga solo en el PC de escritorio con `docker-compose.yml`, va en
HTTP plano y depende de que esa máquina esté encendida y con sesión
iniciada.

### Importantes, pero no impiden usarlo

- **Una sola instancia.** El selector de conexiones de la barra lateral es
  decorativo: el backend vigila la base de `DATABASE_URL` y ninguna más.
- **Tests.** Hay 76 comprobaciones de autenticación (`npm run test:auth`) y
  35 del mapeo del driver de Oracle (`npm test`). Sin cubrir: el driver de
  PostgreSQL, los agentes, el histórico y el frontend entero.

### Deuda menor, asumida a conciencia

- **El escalado a SMS** guarda el valor en la pantalla y nada lo usa: hace
  falta un reconocimiento de alerta que no existe.
- **La vista En vivo no detecta sola que la sesión cayó.** `EventSource` no
  expone el código de estado, así que reintenta en bucle; lo nota alguno de
  los sondeos normales en menos de medio minuto.
- **Sin segundo factor** ni política de caducidad de contraseñas.
- **Las sesiones no sobreviven al reinicio del backend.** Es deliberado; si
  algún día molesta, la solución es persistirlas, no cambiar a JWT.
- **CPU y memoria del host no se muestran**: no las sirve el motor, harían
  falta métricas del nodo.
- **Code-splitting**: el bundle pesa 216 kB gzip — 109 de Recharts, 65 de
  React, 30 de la app y 5 de iconos. Para una herramienta interna que se
  abre una vez y se deja abierta no es un problema; está anotado por si
  algún día lo es.
