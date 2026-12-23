CREATE TABLE IF NOT EXISTS filetools_github_accounts (
    user_uuid UUID PRIMARY KEY REFERENCES users(uuid) ON DELETE CASCADE,
    github_id BIGINT NOT NULL,
    login VARCHAR(255) NOT NULL,
    avatar_url VARCHAR(1024),
    token TEXT NOT NULL,
    method VARCHAR(8) NOT NULL,
    created TIMESTAMP NOT NULL DEFAULT now(),
    updated TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS filetools_github_states (
    state_hash VARCHAR(64) PRIMARY KEY,
    user_uuid UUID NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    return_to VARCHAR(512) NOT NULL,
    expires TIMESTAMP NOT NULL
);
CREATE INDEX IF NOT EXISTS filetools_github_states_expires ON filetools_github_states(expires);

CREATE TABLE IF NOT EXISTS filetools_git_secrets (
    id SMALLINT PRIMARY KEY CHECK (id = 1),
    github_client_secret TEXT
);
