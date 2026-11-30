-- CreateTable
CREATE TABLE "PatResearchNote" (
    "asOf" TIMESTAMP(3),
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "holdings" JSONB NOT NULL DEFAULT '[]',
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "links" JSONB NOT NULL DEFAULT '[]',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "sha256" TEXT NOT NULL,
    "source" TEXT,
    "status" TEXT,
    "summary" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "PatResearchNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PatResearchNoteRevision" (
    "content" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "PatResearchNoteRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PatTradeTicket" (
    "citations" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decidedSha256" TEXT,
    "decisionNote" TEXT,
    "executionNotes" TEXT NOT NULL DEFAULT '',
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "legs" JSONB NOT NULL DEFAULT '[]',
    "placedAt" TIMESTAMP(3),
    "placedNote" TEXT,
    "reasoning" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "sha256" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,
    "withdrawnAt" TIMESTAMP(3),
    "withdrawnNote" TEXT,

    CONSTRAINT "PatTradeTicket_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PatResearchNote_userId_key_key" ON "PatResearchNote"("userId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "PatResearchNoteRevision_userId_key_revision_key" ON "PatResearchNoteRevision"("userId", "key", "revision");

-- CreateIndex
CREATE INDEX "PatTradeTicket_userId_status_idx" ON "PatTradeTicket"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PatTradeTicket_userId_key_key" ON "PatTradeTicket"("userId", "key");
