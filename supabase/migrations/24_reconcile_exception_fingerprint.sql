-- Snapshot of the facts behind an ignored drift issue (who EMS and Intune
-- say has the device). The ignore only holds while the issue's current
-- fingerprint matches, so a changed situation reappears in the drift list.
-- NULL (ignored before this migration) keeps the old behavior: always hidden.

ALTER TABLE reconcile_exceptions
  ADD COLUMN IF NOT EXISTS fingerprint TEXT;
