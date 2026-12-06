-- Base de demostración para el stack local.
--
-- Se ejecuta una sola vez, cuando el volumen está vacío. Su trabajo es que
-- el dashboard tenga algo real que enseñar en cuanto levanta: tablas con
-- volumen suficiente para que los planes de ejecución sean interesantes, y
-- consultas ya ejecutadas para que `pg_stat_statements` no salga vacío.

CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

-- ---------------------------------------------------------------------
-- Esquema
-- ---------------------------------------------------------------------

CREATE TABLE customers (
    id         bigserial PRIMARY KEY,
    tenant_id  int         NOT NULL,
    name       text        NOT NULL,
    email      text        NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE orders (
    id          bigserial PRIMARY KEY,
    tenant_id   int         NOT NULL,
    customer_id bigint      NOT NULL REFERENCES customers (id),
    status      text        NOT NULL,
    total       numeric(12, 2) NOT NULL,
    created_at  timestamptz NOT NULL,
    paid_at     timestamptz
);

CREATE TABLE order_items (
    id         bigserial PRIMARY KEY,
    order_id   bigint NOT NULL REFERENCES orders (id),
    product_id int    NOT NULL,
    qty        int    NOT NULL,
    price      numeric(12, 2) NOT NULL
);

CREATE TABLE products (
    id    bigserial PRIMARY KEY,
    sku   text UNIQUE NOT NULL,
    name  text NOT NULL,
    price numeric(12, 2) NOT NULL
);

-- `events` nace SIN índice sobre el JSONB a propósito: es la tabla que hace
-- que el Profiler tenga algo que señalar.
CREATE TABLE events (
    id         bigserial PRIMARY KEY,
    payload    jsonb       NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- Datos
-- ---------------------------------------------------------------------

INSERT INTO products (sku, name, price)
SELECT 'SKU-' || lpad(g::text, 6, '0'),
       'Producto ' || g,
       (random() * 90000 + 1000)::numeric(12, 2)
FROM generate_series(1, 5000) g;

INSERT INTO customers (tenant_id, name, email, created_at)
SELECT (g % 12) + 1,
       'Cliente ' || g,
       'cliente' || g || '@ejemplo.cl',
       now() - (random() * 400)::int * interval '1 day'
FROM generate_series(1, 20000) g;

INSERT INTO orders (tenant_id, customer_id, status, total, created_at, paid_at)
SELECT c.tenant_id,
       c.id,
       (ARRAY['NEW', 'PAID', 'SHIPPED', 'CANCELLED'])[1 + (random() * 3)::int],
       (random() * 500000 + 5000)::numeric(12, 2),
       now() - (random() * 365)::int * interval '1 day',
       CASE WHEN random() > 0.3 THEN now() - (random() * 300)::int * interval '1 day' END
FROM customers c,
     generate_series(1, 6) rep;

INSERT INTO order_items (order_id, product_id, qty, price)
SELECT o.id,
       1 + (random() * 4999)::int,
       1 + (random() * 4)::int,
       (random() * 90000 + 1000)::numeric(12, 2)
FROM orders o,
     generate_series(1, 3) rep;

INSERT INTO events (payload, created_at)
SELECT jsonb_build_object(
           'type', (ARRAY['view', 'click', 'purchase', 'refund'])[1 + (random() * 3)::int],
           'customer_id', 1 + (random() * 19999)::int,
           'amount', (random() * 100000)::int
       ),
       now() - (random() * 90)::int * interval '1 day'
FROM generate_series(1, 300000) g;

-- Índices: deliberadamente los justos. Faltan los de `created_at` en orders
-- y el GIN de events, que es lo que el Profiler debe detectar.
CREATE INDEX idx_orders_customer ON orders (customer_id);
CREATE INDEX idx_order_items_order ON order_items (order_id);

ANALYZE;

-- ---------------------------------------------------------------------
-- Tráfico inicial, para que pg_stat_statements tenga qué contar
-- ---------------------------------------------------------------------
--
-- Van como sentencias de nivel superior A PROPÓSITO, no dentro de un
-- bloque DO. Con `pg_stat_statements.track=top` lo que ocurre dentro de un
-- DO es anidado y no se registra: el Profiler no vería nada.

-- Rápidas: índice único. Deben salir abajo en la lista.
SELECT * FROM products WHERE sku = 'SKU-000123' LIMIT 1;
SELECT * FROM products WHERE sku = 'SKU-004211' LIMIT 1;
SELECT * FROM products WHERE sku = 'SKU-002884' LIMIT 1;
SELECT * FROM products WHERE sku = 'SKU-000777' LIMIT 1;
SELECT * FROM products WHERE sku = 'SKU-003090' LIMIT 1;

-- Medias: nested loop por order_id.
SELECT * FROM order_items WHERE order_id = 4211;
SELECT * FROM order_items WHERE order_id = 88213;
SELECT * FROM order_items WHERE order_id = 12044;
SELECT * FROM order_items WHERE order_id = 65001;

-- Lenta #1: Seq Scan sobre orders por falta de índice en created_at.
SELECT customer_id, SUM(total) FROM orders WHERE created_at > now() - interval '30 days' GROUP BY customer_id;
SELECT customer_id, SUM(total) FROM orders WHERE created_at > now() - interval '60 days' GROUP BY customer_id;
SELECT customer_id, SUM(total) FROM orders WHERE created_at > now() - interval '90 days' GROUP BY customer_id;

-- Lenta #2: JSONB sin índice GIN.
SELECT count(*) FROM events WHERE payload->>'type' = 'purchase';
SELECT count(*) FROM events WHERE payload->>'type' = 'refund';
SELECT count(*) FROM events WHERE payload->>'type' = 'click';

-- El histórico de pg_stat_statements se deja tal cual: es justo lo que el
-- Profiler va a leer al abrir el dashboard por primera vez.
