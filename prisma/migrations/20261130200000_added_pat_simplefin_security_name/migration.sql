-- CreateTable
CREATE TABLE "PatSimplefinSecurityName" (
    "lastHeldAt" TIMESTAMP(3) NOT NULL,
    "name" TEXT NOT NULL,
    "simplefinAccountId" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,

    CONSTRAINT "PatSimplefinSecurityName_pkey" PRIMARY KEY ("simplefinAccountId","symbol")
);

