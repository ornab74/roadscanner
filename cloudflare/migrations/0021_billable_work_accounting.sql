-- Omitted values fail closed during a rolling deployment: an older Worker can
-- finish safely, while the updated Worker explicitly inserts NULL until it is
-- ready to cross the billable-work boundary.
ALTER TABLE api_requests ADD COLUMN billable_started_at INTEGER DEFAULT 0;
UPDATE api_requests SET billable_started_at=NULL WHERE status!='reserved';

-- The transition to billable work is one-way. Refund eligibility must not be
-- restored after a provider-consuming attempt has begun.
CREATE TRIGGER billable_work_immutable BEFORE UPDATE OF billable_started_at ON api_requests
WHEN OLD.billable_started_at IS NOT NULL
  OR NEW.billable_started_at IS NULL
  OR typeof(NEW.billable_started_at)!='integer'
BEGIN
 SELECT RAISE(ABORT,'billable_work_immutable');
END;

DROP TRIGGER refund_credit;
CREATE TRIGGER refund_credit AFTER UPDATE OF status ON api_requests
WHEN OLD.status='reserved'
 AND NEW.status='refunded'
 AND NEW.billable_started_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM free_scan_usage WHERE request_id=NEW.id)
BEGIN
 UPDATE accounts SET credits=credits+1,updated_at=NEW.updated_at WHERE user_id=NEW.user_id;
 INSERT INTO credit_ledger(id,user_id,delta,reason,external_ref,created_at)
 VALUES('refund:'||NEW.id,NEW.user_id,1,'scan_refund','refund:'||NEW.id,NEW.updated_at);
END;
