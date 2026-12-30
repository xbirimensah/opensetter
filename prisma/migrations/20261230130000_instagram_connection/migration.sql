-- AlterTable
ALTER TABLE "InstagramAccount" ADD COLUMN     "connectionCheck" JSONB,
ADD COLUMN     "connectionCheckedAt" TIMESTAMP(3),
ADD COLUMN     "disconnectedAt" TIMESTAMP(3),
ADD COLUMN     "facebookPageId" TEXT,
ADD COLUMN     "grantedScopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "lastCommentEventAt" TIMESTAMP(3),
ADD COLUMN     "lastMessageEventAt" TIMESTAMP(3),
ADD COLUMN     "loginMethod" TEXT,
ADD COLUMN     "metaAppId" TEXT,
ADD COLUMN     "tokenRefreshFailedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PendingInstagramLogin" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accessToken" TEXT NOT NULL,
    "tokenExpiresAt" TIMESTAMP(3),
    "metaAppId" TEXT,
    "grantedScopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "accounts" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PendingInstagramLogin_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PendingInstagramLogin_workspaceId_idx" ON "PendingInstagramLogin"("workspaceId");

-- CreateIndex
CREATE INDEX "PendingInstagramLogin_expiresAt_idx" ON "PendingInstagramLogin"("expiresAt");

-- AddForeignKey
ALTER TABLE "PendingInstagramLogin" ADD CONSTRAINT "PendingInstagramLogin_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

