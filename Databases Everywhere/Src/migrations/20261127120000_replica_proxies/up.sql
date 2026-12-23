-- A proxy fronts one engine's databases on a server. Members keep their own records:
-- removing a member or the proxy never deletes a database.
CREATE TABLE "com_tomaxikz_databaseseverywhere_proxies" (
    "uuid" uuid PRIMARY KEY,
    "server_uuid" uuid NOT NULL REFERENCES "servers" ("uuid") ON DELETE CASCADE,
    "dbev_node_uuid" uuid NOT NULL REFERENCES "com_tomaxikz_databaseseverywhere_nodes" ("uuid") ON DELETE RESTRICT,
    "name" varchar(64) NOT NULL CHECK (length(btrim("name")) BETWEEN 1 AND 64),
    "protocol" varchar(32) NOT NULL CHECK ("protocol" IN ('postgres', 'mysql', 'mariadb', 'redis', 'valkey', 'mongodb', 'clickhouse', 'qdrant')),
    "username" varchar(63) NOT NULL,
    "password" bytea NOT NULL,
    "public_host" varchar(255) NOT NULL,
    "public_port" integer NOT NULL CHECK ("public_port" BETWEEN 1 AND 65535),
    "backend" varchar(16) NOT NULL CHECK ("backend" IN ('stub', 'dbev')),
    "remote_id" varchar(191),
    "state" varchar(16) NOT NULL DEFAULT 'ready' CHECK ("state" IN ('creating', 'ready', 'failed')),
    "created" timestamptz NOT NULL DEFAULT now(),
    "updated" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "com_tomaxikz_databaseseverywhere_proxies_server_idx"
    ON "com_tomaxikz_databaseseverywhere_proxies" ("server_uuid");

CREATE TABLE "com_tomaxikz_databaseseverywhere_proxy_members" (
    "proxy_uuid" uuid NOT NULL REFERENCES "com_tomaxikz_databaseseverywhere_proxies" ("uuid") ON DELETE CASCADE,
    "database_uuid" uuid NOT NULL REFERENCES "com_tomaxikz_databaseseverywhere_databases" ("uuid") ON DELETE CASCADE,
    "role" varchar(16) NOT NULL CHECK ("role" IN ('primary', 'replica')),
    "state" varchar(16) NOT NULL DEFAULT 'syncing' CHECK ("state" IN ('syncing', 'ready', 'failed')),
    "added_at" timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY ("proxy_uuid", "database_uuid")
);
-- A database serves one proxy at a time, and a proxy has at most one primary.
CREATE UNIQUE INDEX "com_tomaxikz_databaseseverywhere_proxy_members_database_idx"
    ON "com_tomaxikz_databaseseverywhere_proxy_members" ("database_uuid");
CREATE UNIQUE INDEX "com_tomaxikz_databaseseverywhere_proxy_members_primary_idx"
    ON "com_tomaxikz_databaseseverywhere_proxy_members" ("proxy_uuid") WHERE "role" = 'primary';
