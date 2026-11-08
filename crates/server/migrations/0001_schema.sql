CREATE TABLE accounts (
    username text PRIMARY KEY,
    id text NOT NULL UNIQUE,
    password_hash text NOT NULL
);
CREATE TABLE credentials (
    hash bytea PRIMARY KEY,
    username text NOT NULL REFERENCES accounts,
    expires_at timestamptz NOT NULL
);
CREATE TABLE repositories (
    owner text NOT NULL REFERENCES accounts(username),
    name text NOT NULL,
    PRIMARY KEY (owner, name)
);
CREATE TABLE refs (
    owner text NOT NULL,
    name text NOT NULL,
    branch text NOT NULL,
    head text,
    PRIMARY KEY (owner, name, branch),
    FOREIGN KEY (owner, name) REFERENCES repositories
);
CREATE TABLE objects (
    owner text NOT NULL,
    name text NOT NULL,
    id text NOT NULL,
    payload jsonb NOT NULL,
    PRIMARY KEY (owner, name, id),
    FOREIGN KEY (owner, name) REFERENCES repositories
);
CREATE TABLE pull_requests (
    owner text NOT NULL,
    name text NOT NULL,
    number bigint NOT NULL,
    source text NOT NULL,
    target text NOT NULL,
    title text NOT NULL,
    merged_head text,
    PRIMARY KEY (owner, name, number),
    FOREIGN KEY (owner, name) REFERENCES repositories
);

