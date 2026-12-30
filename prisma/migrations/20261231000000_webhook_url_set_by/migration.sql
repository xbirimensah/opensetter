-- AlterTable
ALTER TABLE "WebhookEndpoint" ADD COLUMN     "urlSetById" TEXT;

-- Existing webhooks: whoever last saved the address, from the audit log.
-- Fills the new column only; no webhook is paused by this.
UPDATE "WebhookEndpoint" AS w
SET "urlSetById" = saved."userId"
FROM (
  SELECT DISTINCT ON (e."workspaceId", e."payload"->>'endpointId')
    e."workspaceId", e."payload"->>'endpointId' AS "endpointId", e."payload"->>'actorUserId' AS "userId"
  FROM "OperationalEvent" AS e
  WHERE e."source" = 'AUDIT' AND e."message" = 'webhooks.endpoint_saved'
  ORDER BY e."workspaceId", e."payload"->>'endpointId', e."createdAt" DESC
) AS saved
WHERE w."urlSetById" IS NULL AND w."id" = saved."endpointId" AND w."workspaceId" = saved."workspaceId";
