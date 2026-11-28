LOCK TABLE accounts IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
    IF (SELECT count(*) FROM accounts) > 1 THEN
        RAISE EXCEPTION 'account invitations migration requires at most one existing account';
    END IF;
END $$;

ALTER TABLE accounts ADD COLUMN is_installation_admin boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX accounts_single_installation_admin ON accounts (is_installation_admin) WHERE is_installation_admin;
UPDATE accounts SET is_installation_admin = true;
-- Existing credentials must not silently inherit new installation-wide authority.
DELETE FROM credentials;

CREATE TABLE account_invites (
    invite_id text PRIMARY KEY CHECK (invite_id ~ '^[0-9a-f]{32}$'),
    username text NOT NULL UNIQUE,
    hash bytea NOT NULL UNIQUE CHECK (octet_length(hash) = 32),
    expires_at timestamptz NOT NULL
);
