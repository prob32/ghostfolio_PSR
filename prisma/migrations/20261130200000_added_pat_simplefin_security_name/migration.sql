-- CreateTable
CREATE TABLE "PatSimplefinSecurityName" (
    "name" TEXT NOT NULL,
    "simplefinAccountId" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PatSimplefinSecurityName_pkey" PRIMARY KEY ("simplefinAccountId","symbol")
);

