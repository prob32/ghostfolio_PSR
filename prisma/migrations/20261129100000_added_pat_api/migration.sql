-- CreateTable
CREATE TABLE "PatApiAuditLog" (
    "accessAlias" TEXT NOT NULL,
    "backupId" TEXT,
    "body" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "durationMs" INTEGER,
    "dryRun" BOOLEAN NOT NULL,
    "error" TEXT,
    "id" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "query" JSONB,
    "reason" TEXT,
    "route" TEXT,
    "statusCode" INTEGER,
    "userId" TEXT NOT NULL,

    CONSTRAINT "PatApiAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PatApiBackup" (
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "data" JSONB NOT NULL,
    "id" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "PatApiBackup_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PatApiAuditLog_createdAt_idx" ON "PatApiAuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "PatApiBackup_userId_createdAt_idx" ON "PatApiBackup"("userId", "createdAt");

