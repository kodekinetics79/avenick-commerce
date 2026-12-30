-- A payout account reveal is audited as a view of a protected value.
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'VIEW';
