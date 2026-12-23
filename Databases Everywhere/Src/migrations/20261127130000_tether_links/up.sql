-- Members of a proxy the node cannot run are not syncing; they are recorded as not running.
ALTER TABLE "com_tomaxikz_databaseseverywhere_proxy_members"
    DROP CONSTRAINT "com_tomaxikz_databaseseverywhere_proxy_members_state_check";
ALTER TABLE "com_tomaxikz_databaseseverywhere_proxy_members"
    ADD CONSTRAINT "com_tomaxikz_databaseseverywhere_proxy_members_state_check"
    CHECK ("state" IN ('syncing', 'ready', 'failed', 'not_running'));
UPDATE "com_tomaxikz_databaseseverywhere_proxy_members" m
SET "state" = 'not_running'
FROM "com_tomaxikz_databaseseverywhere_proxies" p
WHERE p."uuid" = m."proxy_uuid" AND p."backend" = 'stub';

-- The intended Tether topology. Nodes read it from their own config file, so nothing here is
-- live until an administrator places the generated block on the node and restarts it.
CREATE TABLE "com_tomaxikz_databaseseverywhere_tether_authority" (
    "singleton" boolean PRIMARY KEY DEFAULT true CHECK ("singleton"),
    "cert_pem" text NOT NULL,
    "key_pem" bytea NOT NULL,
    "created" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE "com_tomaxikz_databaseseverywhere_tether_nodes" (
    "dbev_node_uuid" uuid PRIMARY KEY REFERENCES "com_tomaxikz_databaseseverywhere_nodes" ("uuid") ON DELETE CASCADE,
    "node_id" varchar(63) NOT NULL UNIQUE CHECK ("node_id" ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?$'),
    "address" varchar(64) NOT NULL DEFAULT '',
    "bind" varchar(64) NOT NULL DEFAULT '0.0.0.0:7100',
    "pending_apply" boolean NOT NULL DEFAULT true,
    "applied_at" timestamptz,
    "bundle_issued_at" timestamptz,
    "updated" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE "com_tomaxikz_databaseseverywhere_tether_links" (
    "from_node" uuid NOT NULL REFERENCES "com_tomaxikz_databaseseverywhere_tether_nodes" ("dbev_node_uuid") ON DELETE CASCADE,
    "to_node" uuid NOT NULL REFERENCES "com_tomaxikz_databaseseverywhere_tether_nodes" ("dbev_node_uuid") ON DELETE CASCADE,
    "created" timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY ("from_node", "to_node"),
    CHECK ("from_node" <> "to_node")
);

CREATE TABLE "com_tomaxikz_databaseseverywhere_tether_forwards" (
    "from_node" uuid NOT NULL,
    "to_node" uuid NOT NULL,
    "protocol" varchar(32) NOT NULL CHECK ("protocol" IN ('postgres', 'redis', 'valkey', 'mariadb', 'mysql', 'mongodb', 'clickhouse', 'clickhouse_http', 'qdrant')),
    "bind_ip" varchar(45) NOT NULL DEFAULT '0.0.0.0',
    "bind_port" integer NOT NULL CHECK ("bind_port" BETWEEN 1 AND 65535),
    "public" boolean NOT NULL DEFAULT false,
    PRIMARY KEY ("from_node", "to_node", "protocol"),
    FOREIGN KEY ("from_node", "to_node") REFERENCES "com_tomaxikz_databaseseverywhere_tether_links" ("from_node", "to_node") ON DELETE CASCADE,
    UNIQUE ("from_node", "bind_port")
);
