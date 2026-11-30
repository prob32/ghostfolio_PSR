-- CreateTable
CREATE TABLE "PatFactorModel" (
    "asOf" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "sha256" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "PatFactorModel_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PatFactorModel_userId_asOf_idx" ON "PatFactorModel"("userId", "asOf");

-- CreateIndex
CREATE UNIQUE INDEX "PatFactorModel_userId_key_key" ON "PatFactorModel"("userId", "key");
