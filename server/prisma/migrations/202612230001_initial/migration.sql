CREATE TYPE "Role" AS ENUM ('USER', 'ADMIN');
CREATE TYPE "AccountKind" AS ENUM ('CUSTOMER', 'CLEARING');
CREATE TYPE "TransactionType" AS ENUM ('TRANSFER', 'TOPUP');
CREATE TYPE "TransactionStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED');

CREATE TABLE "User" (
  "id" UUID NOT NULL PRIMARY KEY,
  "email" VARCHAR(254) NOT NULL,
  "name" VARCHAR(100) NOT NULL,
  "passwordHash" VARCHAR(255) NOT NULL,
  "role" "Role" NOT NULL DEFAULT 'USER',
  "activityVersion" BIGINT NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

CREATE TABLE "RefreshSession" (
  "id" UUID NOT NULL PRIMARY KEY,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE RESTRICT,
  "tokenHash" CHAR(64) NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "revokedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "RefreshSession_userId_idx" ON "RefreshSession"("userId");
CREATE INDEX "RefreshSession_expiresAt_idx" ON "RefreshSession"("expiresAt");

CREATE TABLE "Account" (
  "id" UUID NOT NULL PRIMARY KEY,
  "ownerId" UUID REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE SET NULL,
  "kind" "AccountKind" NOT NULL DEFAULT 'CUSTOMER',
  "name" VARCHAR(80) NOT NULL,
  "currency" CHAR(3) NOT NULL DEFAULT 'USD',
  "balanceMinor" BIGINT NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Account_owner_balance_check" CHECK (
    ("kind" = 'CUSTOMER' AND "ownerId" IS NOT NULL AND "balanceMinor" >= 0)
    OR ("kind" = 'CLEARING' AND "ownerId" IS NULL AND "id" = '00000000-0000-4000-8000-000000000001')
  ),
  CONSTRAINT "Account_currency_check" CHECK ("currency" = 'USD')
);
CREATE INDEX "Account_ownerId_createdAt_id_idx" ON "Account"("ownerId", "createdAt", "id");

CREATE TABLE "Category" (
  "id" VARCHAR(32) NOT NULL PRIMARY KEY,
  "name" VARCHAR(60) NOT NULL
);
CREATE UNIQUE INDEX "Category_name_key" ON "Category"("name");

CREATE TABLE "FinancialTransaction" (
  "id" UUID NOT NULL PRIMARY KEY,
  "actorId" UUID NOT NULL REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE RESTRICT,
  "sourceAccountId" UUID NOT NULL REFERENCES "Account"("id") ON UPDATE CASCADE ON DELETE RESTRICT,
  "targetAccountId" UUID NOT NULL REFERENCES "Account"("id") ON UPDATE CASCADE ON DELETE RESTRICT,
  "amountMinor" BIGINT NOT NULL,
  "type" "TransactionType" NOT NULL,
  "status" "TransactionStatus" NOT NULL,
  "description" VARCHAR(180),
  "categoryId" VARCHAR(32) REFERENCES "Category"("id") ON UPDATE CASCADE ON DELETE SET NULL,
  "idempotencyKey" VARCHAR(128),
  "requestFingerprint" CHAR(64),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "settledAt" TIMESTAMPTZ(3),
  CONSTRAINT "FinancialTransaction_amount_check" CHECK ("amountMinor" BETWEEN 1 AND 999999999999),
  CONSTRAINT "FinancialTransaction_accounts_check" CHECK ("sourceAccountId" <> "targetAccountId"),
  CONSTRAINT "FinancialTransaction_status_check" CHECK (
    ("status" = 'PENDING' AND "settledAt" IS NULL)
    OR ("status" IN ('COMPLETED', 'FAILED') AND "settledAt" IS NOT NULL)
  ),
  CONSTRAINT "FinancialTransaction_type_check" CHECK ("type" <> 'TRANSFER' OR "status" = 'COMPLETED'),
  CONSTRAINT "FinancialTransaction_idempotency_check" CHECK (("idempotencyKey" IS NULL) = ("requestFingerprint" IS NULL))
);
CREATE UNIQUE INDEX "FinancialTransaction_actorId_type_idempotencyKey_key" ON "FinancialTransaction"("actorId", "type", "idempotencyKey");
CREATE INDEX "FinancialTransaction_sourceAccountId_createdAt_id_idx" ON "FinancialTransaction"("sourceAccountId", "createdAt", "id");
CREATE INDEX "FinancialTransaction_targetAccountId_createdAt_id_idx" ON "FinancialTransaction"("targetAccountId", "createdAt", "id");
CREATE INDEX "FinancialTransaction_status_createdAt_id_idx" ON "FinancialTransaction"("status", "createdAt", "id");
CREATE INDEX "FinancialTransaction_categoryId_createdAt_id_idx" ON "FinancialTransaction"("categoryId", "createdAt", "id");
CREATE INDEX "FinancialTransaction_completed_settledAt_idx" ON "FinancialTransaction"("settledAt") WHERE "status" = 'COMPLETED';

CREATE TABLE "LedgerEntry" (
  "id" UUID NOT NULL PRIMARY KEY,
  "transactionId" UUID NOT NULL REFERENCES "FinancialTransaction"("id") ON UPDATE CASCADE ON DELETE RESTRICT,
  "accountId" UUID NOT NULL REFERENCES "Account"("id") ON UPDATE CASCADE ON DELETE RESTRICT,
  "deltaMinor" BIGINT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LedgerEntry_delta_check" CHECK ("deltaMinor" BETWEEN -999999999999 AND 999999999999 AND "deltaMinor" <> 0)
);
CREATE UNIQUE INDEX "LedgerEntry_transactionId_accountId_key" ON "LedgerEntry"("transactionId", "accountId");
CREATE INDEX "LedgerEntry_accountId_createdAt_idx" ON "LedgerEntry"("accountId", "createdAt");

CREATE TABLE "AuditLog" (
  "id" UUID NOT NULL PRIMARY KEY,
  "actorId" UUID REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE SET NULL,
  "action" VARCHAR(64) NOT NULL,
  "entityId" UUID,
  "metadata" JSONB,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "AuditLog_createdAt_id_idx" ON "AuditLog"("createdAt", "id");
CREATE INDEX "AuditLog_actorId_createdAt_idx" ON "AuditLog"("actorId", "createdAt");

CREATE TABLE "WebhookEvent" (
  "id" UUID NOT NULL PRIMARY KEY,
  "transactionId" UUID NOT NULL REFERENCES "FinancialTransaction"("id") ON UPDATE CASCADE ON DELETE RESTRICT,
  "status" "TransactionStatus" NOT NULL,
  "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WebhookEvent_status_check" CHECK ("status" IN ('COMPLETED', 'FAILED'))
);
CREATE INDEX "WebhookEvent_transactionId_receivedAt_idx" ON "WebhookEvent"("transactionId", "receivedAt");

INSERT INTO "Account" ("id", "kind", "name") VALUES ('00000000-0000-4000-8000-000000000001', 'CLEARING', 'Virtual payment clearing');
INSERT INTO "Category" ("id", "name") VALUES
  ('food', 'Food & groceries'), ('transport', 'Transport'), ('shopping', 'Shopping'),
  ('bills', 'Bills & utilities'), ('leisure', 'Leisure'), ('education', 'Education'), ('other', 'Other');

CREATE FUNCTION fincore_account_guard() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."balanceMinor" <> 0 THEN
      RAISE EXCEPTION 'Accounts start at zero' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF NEW."id" <> OLD."id" OR NEW."kind" <> OLD."kind"
        OR NEW."ownerId" IS DISTINCT FROM OLD."ownerId" OR NEW."currency" <> OLD."currency" THEN
      RAISE EXCEPTION 'Account identity is immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW."balanceMinor" <> OLD."balanceMinor" AND pg_trigger_depth() < 2 THEN
      RAISE EXCEPTION 'Balance changes require a ledger entry' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER account_guard BEFORE INSERT OR UPDATE ON "Account"
FOR EACH ROW EXECUTE FUNCTION fincore_account_guard();

CREATE FUNCTION fincore_append_balance() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "Account" SET "balanceMinor" = "balanceMinor" + NEW."deltaMinor" WHERE "id" = NEW."accountId";
  RETURN NEW;
END
$$;

CREATE TRIGGER ledger_projects_balance AFTER INSERT ON "LedgerEntry"
FOR EACH ROW EXECUTE FUNCTION fincore_append_balance();

CREATE FUNCTION fincore_immutable_record() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Record is immutable' USING ERRCODE = '23514';
END
$$;

CREATE TRIGGER ledger_immutable BEFORE UPDATE OR DELETE ON "LedgerEntry"
FOR EACH ROW EXECUTE FUNCTION fincore_immutable_record();
CREATE TRIGGER audit_immutable BEFORE UPDATE OR DELETE ON "AuditLog"
FOR EACH ROW EXECUTE FUNCTION fincore_immutable_record();
CREATE TRIGGER webhooks_immutable BEFORE UPDATE OR DELETE ON "WebhookEvent"
FOR EACH ROW EXECUTE FUNCTION fincore_immutable_record();

CREATE FUNCTION fincore_transaction_guard() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Transactions cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF OLD."status" <> 'PENDING' OR NEW."status" NOT IN ('COMPLETED', 'FAILED')
      OR (to_jsonb(OLD) - 'status' - 'settledAt') IS DISTINCT FROM (to_jsonb(NEW) - 'status' - 'settledAt') THEN
    RAISE EXCEPTION 'Only settlement of pending transactions is allowed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER transaction_guard BEFORE UPDATE OR DELETE ON "FinancialTransaction"
FOR EACH ROW EXECUTE FUNCTION fincore_transaction_guard();

CREATE FUNCTION fincore_check_ledger() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE
  transfer "FinancialTransaction"%ROWTYPE;
  tx_id UUID;
  n INTEGER;
  debit_count INTEGER;
  credit_count INTEGER;
  source_owner UUID;
  target_owner UUID;
  source_kind "AccountKind";
  target_kind "AccountKind";
BEGIN
  IF TG_TABLE_NAME = 'LedgerEntry' THEN
    tx_id := NEW."transactionId";
  ELSE
    tx_id := NEW."id";
  END IF;
  SELECT * INTO STRICT transfer FROM "FinancialTransaction" WHERE "id" = tx_id;
  SELECT "kind", "ownerId" INTO STRICT source_kind, source_owner FROM "Account" WHERE "id" = transfer."sourceAccountId";
  SELECT "kind", "ownerId" INTO STRICT target_kind, target_owner FROM "Account" WHERE "id" = transfer."targetAccountId";
  IF (transfer."type" = 'TRANSFER' AND (source_kind <> 'CUSTOMER' OR target_kind <> 'CUSTOMER'
      OR source_owner IS DISTINCT FROM transfer."actorId"))
     OR (transfer."type" = 'TOPUP' AND (source_kind <> 'CLEARING' OR target_kind <> 'CUSTOMER'
      OR target_owner IS DISTINCT FROM transfer."actorId")) THEN
    RAISE EXCEPTION 'Invalid transaction accounts' USING ERRCODE = '23514';
  END IF;
  SELECT COUNT(*),
    COUNT(*) FILTER (WHERE "accountId" = transfer."sourceAccountId" AND "deltaMinor" = -transfer."amountMinor"),
    COUNT(*) FILTER (WHERE "accountId" = transfer."targetAccountId" AND "deltaMinor" = transfer."amountMinor")
    INTO n, debit_count, credit_count FROM "LedgerEntry" WHERE "transactionId" = tx_id;
  IF (transfer."status" = 'COMPLETED' AND (n <> 2 OR debit_count <> 1 OR credit_count <> 1))
     OR (transfer."status" <> 'COMPLETED' AND n <> 0) THEN
    RAISE EXCEPTION 'Transaction and ledger entries disagree' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER transaction_ledger_check AFTER INSERT OR UPDATE ON "FinancialTransaction"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fincore_check_ledger();
CREATE CONSTRAINT TRIGGER ledger_transaction_check AFTER INSERT ON "LedgerEntry"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fincore_check_ledger();
