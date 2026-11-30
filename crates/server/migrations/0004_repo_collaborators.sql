CREATE TABLE repo_collaborators (
    owner text NOT NULL,
    name text NOT NULL,
    username text NOT NULL REFERENCES accounts(username) ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('read', 'write')),
    invite_id text NOT NULL UNIQUE CHECK (invite_id ~ '^[0-9a-f]{32}$'),
    accepted boolean NOT NULL DEFAULT false,
    PRIMARY KEY (owner, name, username),
    FOREIGN KEY (owner, name) REFERENCES repositories(owner, name) ON DELETE CASCADE,
    CHECK (owner <> username)
);

CREATE INDEX repo_collaborators_by_account ON repo_collaborators(username, accepted, owner, name);
