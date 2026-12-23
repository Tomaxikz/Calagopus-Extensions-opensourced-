CREATE TABLE IF NOT EXISTS server_importer_profiles (
    uuid UUID PRIMARY KEY,
    server_uuid UUID NOT NULL REFERENCES servers(uuid) ON DELETE CASCADE,
    user_uuid UUID NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    protocol VARCHAR(8) NOT NULL,
    auth_method VARCHAR(16) NOT NULL,
    host VARCHAR(255) NOT NULL,
    port INTEGER NOT NULL,
    username VARCHAR(255) NOT NULL,
    password TEXT,
    ssh_key TEXT,
    ssh_key_passphrase TEXT,
    host_key_fingerprint VARCHAR(255),
    source_path VARCHAR(1024) NOT NULL DEFAULT '/',
    destination_path VARCHAR(1024) NOT NULL DEFAULT '/',
    created TIMESTAMP NOT NULL DEFAULT now(),
    updated TIMESTAMP NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS server_importer_profiles_scope ON server_importer_profiles(server_uuid, user_uuid);

CREATE TABLE IF NOT EXISTS server_importer_jobs (
    uuid UUID PRIMARY KEY,
    server_uuid UUID NOT NULL REFERENCES servers(uuid) ON DELETE CASCADE,
    user_uuid UUID REFERENCES users(uuid) ON DELETE SET NULL,
    status VARCHAR(16) NOT NULL,
    protocol VARCHAR(8) NOT NULL,
    auth_method VARCHAR(16) NOT NULL,
    host VARCHAR(255) NOT NULL,
    host_address VARCHAR(64) NOT NULL,
    port INTEGER NOT NULL,
    username VARCHAR(255) NOT NULL,
    password TEXT,
    ssh_key TEXT,
    ssh_key_passphrase TEXT,
    host_key_fingerprint VARCHAR(255),
    source_path VARCHAR(1024) NOT NULL,
    destination_path VARCHAR(1024) NOT NULL,
    selected_items JSONB,
    retry_paths JSONB,
    wipe BOOLEAN NOT NULL DEFAULT FALSE,
    start_after BOOLEAN NOT NULL DEFAULT FALSE,
    progress_mode VARCHAR(8) NOT NULL,
    source_consistency VARCHAR(16),
    symlink_mode VARCHAR(8) NOT NULL,
    verification VARCHAR(16) NOT NULL,
    total_files BIGINT NOT NULL DEFAULT -1,
    processed_files BIGINT NOT NULL DEFAULT 0,
    total_bytes BIGINT NOT NULL DEFAULT -1,
    processed_bytes BIGINT NOT NULL DEFAULT 0,
    current_file VARCHAR(2048),
    error TEXT,
    report JSONB,
    token_hash VARCHAR(64),
    token_expires TIMESTAMP,
    fetched TIMESTAMP,
    heartbeat TIMESTAMP,
    completed TIMESTAMP,
    panel_verifying BOOLEAN NOT NULL DEFAULT FALSE,
    created TIMESTAMP NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS server_importer_jobs_server_created ON server_importer_jobs(server_uuid, created DESC);
CREATE INDEX IF NOT EXISTS server_importer_jobs_status ON server_importer_jobs(status);

CREATE TABLE IF NOT EXISTS server_importer_settings (
    id SMALLINT PRIMARY KEY CHECK (id = 1),
    settings JSONB NOT NULL
);
