-- Track ownership and application retention in the same ledger that charges R2
-- objects. The global ceiling remains an emergency cap; each owner defaults to
-- one quarter of it so a single tenant cannot consume the shared reserve.
ALTER TABLE report_storage_budget ADD COLUMN max_owner_bytes INTEGER NOT NULL DEFAULT 268435456 CHECK(max_owner_bytes>0);
ALTER TABLE report_storage_budget ADD COLUMN max_owner_objects INTEGER NOT NULL DEFAULT 2500 CHECK(max_owner_objects>0);
ALTER TABLE report_storage_objects ADD COLUMN owner_id TEXT;
ALTER TABLE report_storage_objects ADD COLUMN expires_at INTEGER;

-- Existing application keys are reports/<owner>/... or garage/<owner>/....
-- Keep malformed legacy keys charged to one fail-closed owner instead of
-- dropping accounting during migration.
UPDATE report_storage_objects
SET owner_id=CASE
 WHEN instr(object_key,'/')>0 AND instr(substr(object_key,instr(object_key,'/')+1),'/')>0
 THEN substr(object_key,instr(object_key,'/')+1,instr(substr(object_key,instr(object_key,'/')+1),'/')-1)
 ELSE '__legacy__'
END;

-- Report access is bounded by the originating request's 90-day window. The
-- ledger timestamp is a safe fallback for orphaned or ambiguous legacy writes.
UPDATE report_storage_objects SET expires_at=created_at+7776000 WHERE object_key GLOB 'reports/*';
UPDATE report_storage_objects
SET expires_at=COALESCE((
 SELECT request.created_at+7776000 FROM api_requests AS request
 WHERE object_key='reports/'||request.user_id||'/'||request.id||'.json'
),expires_at)
WHERE object_key GLOB 'reports/*/*.json';
UPDATE report_storage_objects
SET expires_at=COALESCE((
 SELECT source.created_at+7776000
 FROM home_assessments AS home JOIN api_requests AS source ON source.id=home.source_request_id
 WHERE object_key='reports/'||home.user_id||'/home-'||home.id||'.json'
),expires_at)
WHERE object_key GLOB 'reports/*/home-*.json';

CREATE INDEX report_storage_owner ON report_storage_objects(owner_id);
CREATE INDEX report_storage_expiry ON report_storage_objects(expires_at,state);
CREATE TRIGGER report_storage_owner_required BEFORE INSERT ON report_storage_objects
WHEN NEW.owner_id IS NULL OR length(NEW.owner_id)=0 OR length(CAST(NEW.owner_id AS BLOB))>128 OR NEW.owner_id GLOB '*[^A-Za-z0-9_-]*'
BEGIN SELECT RAISE(ABORT,'invalid_storage_owner'); END;
CREATE TRIGGER report_storage_owner_key BEFORE INSERT ON report_storage_objects
WHEN NEW.object_key NOT GLOB ('reports/'||NEW.owner_id||'/*') AND NEW.object_key NOT GLOB ('garage/'||NEW.owner_id||'/*')
BEGIN SELECT RAISE(ABORT,'invalid_storage_owner'); END;
CREATE TRIGGER report_storage_owner_quota BEFORE INSERT ON report_storage_objects
WHEN (SELECT initialized FROM report_storage_budget WHERE id=1)=1 AND (
 (SELECT COALESCE(SUM(byte_length),0)+NEW.byte_length FROM report_storage_objects WHERE owner_id=NEW.owner_id)>(SELECT max_owner_bytes FROM report_storage_budget WHERE id=1)
 OR (SELECT COUNT(*)+1 FROM report_storage_objects WHERE owner_id=NEW.owner_id)>(SELECT max_owner_objects FROM report_storage_budget WHERE id=1)
)
BEGIN SELECT RAISE(ABORT,'report_owner_storage_full'); END;
CREATE TRIGGER report_storage_policy_immutable BEFORE UPDATE OF owner_id,expires_at ON report_storage_objects
WHEN NEW.owner_id IS NOT OLD.owner_id OR NEW.expires_at IS NOT OLD.expires_at
BEGIN SELECT RAISE(ABORT,'report_storage_policy_immutable'); END;
