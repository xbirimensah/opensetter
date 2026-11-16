-- Shared read point per conversation (team inbox): a thread is unread while
-- an inbound message is newer than "lastReadAt".
ALTER TABLE "DmConversation" ADD COLUMN "lastReadAt" TIMESTAMP(3);

-- Every thread that exists at deploy starts as read, so the inbox does not
-- open with hundreds of old unread threads. New messages after this point
-- are unread.
UPDATE "DmConversation" SET "lastReadAt" = CURRENT_TIMESTAMP;
