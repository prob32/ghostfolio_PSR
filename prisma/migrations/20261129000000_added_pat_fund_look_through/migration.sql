-- CreateTable
CREATE TABLE "PatFundLookThrough" (
    "accessionNumber" TEXT,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "countries" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "error" TEXT,
    "holdings" INTEGER NOT NULL DEFAULT 0,
    "reportDate" TEXT,
    "seriesId" TEXT,
    "status" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "symbolProfileId" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "writtenHash" TEXT,

    CONSTRAINT "PatFundLookThrough_pkey" PRIMARY KEY ("symbolProfileId")
);
