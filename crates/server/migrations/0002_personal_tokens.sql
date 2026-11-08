DELETE FROM credentials;

CREATE TABLE personal_tokens (
    token_id text PRIMARY KEY,
    hash bytea NOT NULL UNIQUE,
    username text NOT NULL REFERENCES accounts(username),
    name text NOT NULL,
    scopes text[] NOT NULL,
    repositories text[] NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
);

CREATE INDEX personal_tokens_username ON personal_tokens(username);
