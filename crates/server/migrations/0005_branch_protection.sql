ALTER TABLE pull_requests ADD COLUMN creator text;

CREATE TABLE branch_rules (
    owner text NOT NULL,
    name text NOT NULL,
    branch text NOT NULL,
    revision text NOT NULL CHECK (revision ~ '^[0-9a-f]{32}$'),
    minimum_approvals integer NOT NULL CHECK (minimum_approvals BETWEEN 1 AND 10),
    reviewers text[] NOT NULL CHECK (cardinality(reviewers) BETWEEN 1 AND 20),
    mergers text[] NOT NULL CHECK (cardinality(mergers) BETWEEN 1 AND 20),
    PRIMARY KEY (owner, name, branch),
    FOREIGN KEY (owner, name, branch) REFERENCES refs(owner, name, branch) ON DELETE CASCADE
);

CREATE TABLE branch_rule_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner text NOT NULL,
    name text NOT NULL,
    branch text NOT NULL,
    actor text NOT NULL,
    changed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    old_rule jsonb,
    new_rule jsonb,
    FOREIGN KEY (owner, name) REFERENCES repositories(owner, name) ON DELETE CASCADE
);

CREATE TABLE pr_approvals (
    owner text NOT NULL,
    name text NOT NULL,
    number bigint NOT NULL,
    username text NOT NULL REFERENCES accounts(username) ON DELETE CASCADE,
    source_head text NOT NULL,
    target_head text,
    rule_revision text NOT NULL,
    PRIMARY KEY (owner, name, number, username),
    FOREIGN KEY (owner, name, number) REFERENCES pull_requests(owner, name, number) ON DELETE CASCADE
);
CREATE INDEX pr_approvals_by_reviewer ON pr_approvals (owner, name, username);
