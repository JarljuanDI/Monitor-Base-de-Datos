#!/bin/bash
# Crea el usuario de solo lectura que usa el backend.
#
# Es exactamente el que describe el modal «Permisos necesarios» de la
# interfaz: `pg_monitor` más CONNECT, nada más. Con eso alcanza para leer
# pg_stat_activity, pg_locks y pg_stat_statements, y no alcanza para leer
# una sola fila de datos de cliente. Esa es justamente la idea.
set -euo pipefail

: "${SENTINEL_RO_PASSWORD:?falta SENTINEL_RO_PASSWORD en el entorno del contenedor}"

psql -v ON_ERROR_STOP=1 \
     --username "$POSTGRES_USER" \
     --dbname "$POSTGRES_DB" \
     -v ro_pass="$SENTINEL_RO_PASSWORD" \
     -v dbname="$POSTGRES_DB" <<'EOSQL'
CREATE ROLE sentinel_ro LOGIN PASSWORD :'ro_pass';

-- pg_monitor agrupa pg_read_all_stats, pg_read_all_settings y
-- pg_stat_scan_tables: es lo que permite ver las consultas de OTROS
-- usuarios en pg_stat_activity.
GRANT pg_monitor TO sentinel_ro;
GRANT CONNECT ON DATABASE :"dbname" TO sentinel_ro;

-- Para que la herramienta pueda calcular tamaños de tablas e índices.
GRANT USAGE ON SCHEMA public TO sentinel_ro;
EOSQL

echo "[init] rol sentinel_ro creado (solo lectura de estadísticas)"
