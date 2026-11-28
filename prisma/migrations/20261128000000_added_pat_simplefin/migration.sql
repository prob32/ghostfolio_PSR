-- CreateTable
CREATE TABLE "PatSimplefinAccount" (
    "accountId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "currency" TEXT,
    "id" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMP(3),
    "name" TEXT,
    "orgDomain" TEXT,
    "orgName" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "PatSimplefinAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PatSimplefinSyncRun" (
    "dryRun" BOOLEAN NOT NULL,
    "error" TEXT,
    "finishedAt" TIMESTAMP(3),
    "id" TEXT NOT NULL,
    "requestCount" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL,
    "summary" JSONB,
    "trigger" TEXT NOT NULL,

    CONSTRAINT "PatSimplefinSyncRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PatSimplefinTransaction" (
    "amount" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "description" TEXT,
    "id" TEXT NOT NULL,
    "memo" TEXT,
    "payee" TEXT,
    "postedAt" TIMESTAMP(3) NOT NULL,
    "quantity" DOUBLE PRECISION,
    "simplefinAccountId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "symbol" TEXT,
    "type" TEXT NOT NULL,
    "unitPrice" DOUBLE PRECISION,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PatSimplefinTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PatSimplefinAccount_accountId_idx" ON "PatSimplefinAccount"("accountId");

-- CreateIndex
CREATE INDEX "PatSimplefinAccount_userId_idx" ON "PatSimplefinAccount"("userId");

-- CreateIndex
CREATE INDEX "PatSimplefinSyncRun_startedAt_idx" ON "PatSimplefinSyncRun"("startedAt");

-- CreateIndex
CREATE INDEX "PatSimplefinTransaction_simplefinAccountId_postedAt_idx" ON "PatSimplefinTransaction"("simplefinAccountId", "postedAt");

-- CreateIndex
CREATE INDEX "PatSimplefinTransaction_status_idx" ON "PatSimplefinTransaction"("status");

