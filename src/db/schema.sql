-- Form registry: every built revision of an official court form is retained, so any
-- receipt can be traced to (and the document regenerated from) the exact form it used.
CREATE TABLE IF NOT EXISTS form_versions (
    form_id         text        NOT NULL,
    revision        text        NOT NULL,
    status          text        NOT NULL CHECK (status IN ('pending_approval', 'approved', 'retired')),
    source_sha256   text        NOT NULL,
    tagged_sha256   text        NOT NULL,
    source_key      text        NOT NULL,
    tagged_key      text        NOT NULL,
    build_record    jsonb       NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    approved_at     timestamptz,
    approved_by     text,
    PRIMARY KEY (form_id, revision)
);

CREATE TABLE IF NOT EXISTS documents (
    id              uuid        PRIMARY KEY,
    form_id         text        NOT NULL,
    revision        text        NOT NULL,
    matter_id       text        NOT NULL,
    job_id          uuid,
    output_key      text        NOT NULL,
    output_sha256   text        NOT NULL,
    receipt         jsonb       NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (form_id, revision) REFERENCES form_versions (form_id, revision)
);
CREATE INDEX IF NOT EXISTS documents_matter_idx ON documents (matter_id);

-- Durable job queue: survives restarts; workers claim jobs with FOR UPDATE SKIP LOCKED.
CREATE TABLE IF NOT EXISTS jobs (
    id              uuid        PRIMARY KEY,
    status          text        NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
    request         jsonb       NOT NULL,
    result          jsonb,
    error           jsonb,
    attempts        int         NOT NULL DEFAULT 0,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_queued_idx ON jobs (created_at) WHERE status = 'queued';
