# Decisions log

Decisions made while the owner was away, scored with a weighted matrix.
Criteria and weights: safety and reversibility 30, fit to the stated goal 25,
Meta, legal and platform compliance 15, effort and time 15, maintainability 15.
Scores are 1 to 5; the total is the weighted average.

## 2026-10-12: Flows (ManyChat rebuild for Instagram)

### 1. Flow editor style

| Option | Safety | Fit | Compliance | Effort | Maint. | Total |
|---|---|---|---|---|---|---|
| Structured step list with routing pickers | 5 | 3 | 5 | 4 | 4 | **4.20** |
| Free canvas (React Flow, like ManyChat) | 4 | 5 | 5 | 2 | 3 | 3.95 |
| Raw JSON editor | 5 | 1 | 5 | 5 | 3 | 3.70 |

Picked the step list. A canvas can come later on the same graph JSON; nothing in the data model is tied to the editor.

Superseded the same day by the owner (see "Campaigns merged into Flows" below): the editor is now a canvas on the same graph JSON.

### 2. "Message people when they follow me"

ManyChat's "Follow to DM" runs on a Meta partner-only beta. The public Instagram webhooks have no follow event (checked Meta's webhook field list and changelog through 2026).

| Option | Safety | Fit | Compliance | Effort | Maint. | Total |
|---|---|---|---|---|---|---|
| Store a `new_follower` trigger, fire it only when Meta delivers follow events | 5 | 3 | 5 | 4 | 4 | **4.20** |
| Skip it | 5 | 1 | 5 | 5 | 5 | 4.00 |
| Browser automation that watches new followers and DMs them | 1 | 5 | 1 | 2 | 2 | 2.30 |

Browser automation scored lowest: it breaks Instagram's terms and risks a ban on the connected account.

### 3. Deploy tonight or stage for the morning

| Option | Safety | Fit | Compliance | Effort | Maint. | Total |
|---|---|---|---|---|---|---|
| Stage on the server, deploy with the owner in the morning | 5 | 3 | 5 | 5 | 4 | **4.35** |
| Deploy tonight, flows off by default, rollback ready | 4 | 5 | 5 | 3 | 4 | 4.25 |
| Deploy tonight, everything on | 3 | 5 | 5 | 3 | 4 | 3.95 |

The live instance answers real leads overnight (AI setter, follow-ups), and the first comment campaign was days away, so waiting cost nothing.

### 4. Where uploaded and inbound media live

| Option | Safety | Fit | Compliance | Effort | Maint. | Total |
|---|---|---|---|---|---|---|
| Local disk (`MEDIA_DIR`, default `./data/media`) | 4 | 5 | 5 | 5 | 4 | **4.55** |
| S3 / R2 bucket | 4 | 4 | 5 | 2 | 4 | 3.85 |

### 5. Inbound media (voice notes, photos)

Meta's CDN links expire, so a stored URL alone stops playing after a while.

| Option | Safety | Fit | Compliance | Effort | Maint. | Total |
|---|---|---|---|---|---|---|
| Download a copy when the message is mirrored | 4 | 5 | 4 | 4 | 4 | **4.25** |
| Proxy the CDN URL on view only | 5 | 2 | 5 | 5 | 4 | 4.10 |

### 6. Where comment triggers live

| Option | Safety | Fit | Compliance | Effort | Maint. | Total |
|---|---|---|---|---|---|---|
| Reuse campaigns (`Automation.flowId`) | 5 | 4 | 5 | 5 | 4 | **4.60** |
| New comment trigger type inside flows | 4 | 5 | 5 | 2 | 3 | 3.95 |

Reusing campaigns keeps the post picker, keyword matching, public reply rotation, dedupe, rate limits and the polling reconciler that already work.

Still true after the merge below: a comment trigger is the same Automation row, only edited from the flow.

### 7. Flows and the AI setter

| Option | Safety | Fit | Compliance | Effort | Maint. | Total |
|---|---|---|---|---|---|---|
| A flow consumes only what it asked for (input answers, first reply after a private reply, its buttons, its keywords) | 4 | 4 | 5 | 4 | 4 | **4.15** |
| Block the setter during any active run | 4 | 3 | 5 | 5 | 4 | 4.05 |

### 8. Voice note transcription for the AI setter

| Option | Safety | Fit | Compliance | Effort | Maint. | Total |
|---|---|---|---|---|---|---|
| Not now; the setter sees "[Voice message]" | 5 | 3 | 5 | 5 | 5 | **4.50** |
| Transcribe with an external Whisper API | 3 | 4 | 3 | 3 | 3 | 3.25 |

Sending prospects' voice notes to a third party needs a privacy decision from the owner first.

### Owner decisions (asked, not scored)

- Lead magnet link: a shared document (anyone with the link can view).
- Captured emails go to the owner's CRM only, with `consent=false` (never to the newsletter).
- Flow shape: button first (private reply with "Ja, schick her"), then email, then the link.

## 2026-10-12: Campaigns merged into Flows (owner decision)

The owner asked for one "Flows" section with a ManyChat-style canvas ("combine campaign and flows into flows").

- Data: no schema change. A comment trigger is an Automation row with `flowId`; the flow API merges and syncs them, `isActive` follows the flow status, deleting a flow deletes its comment triggers.
- Live flows do not autosave; edits wait for "Publish". Drafts and paused flows autosave.
- Classic campaigns (no flow) stay as they are, listed with a Classic badge; no automatic conversion.
- Canvas: `@xyflow/react` 12 (MIT, React 19 compatible).

## 2026-11-15: Multiple accounts, ManyChat style (owner decision)

The owner asked for ManyChat-style accounts: one person can be in many accounts, switches between them, and sees only the accounts they are a member of. One OpenSetter account (workspace) is one Instagram account.

- Active account: an httpOnly cookie `opensetter_workspace` holding a workspace id. It is only a preference: every request checks membership (`resolveWorkspaceMembership`) and falls back to the user's first membership, so a forged id never opens another account. All pages and API routes already scope through `getCurrentWorkspaceContext` / `getCurrentWorkspaceId`; the webhook, worker and `/api/v1` key their work off the Instagram account or API key, not the session.
- Switcher in the top bar lists the user's memberships by Instagram handle and picture (`/api/workspaces/[id]/avatar`, members only). Switching reloads the app and clears the tab's sessionStorage.
- "Add account" (operators only, `OPENSETTER_OPERATOR_EMAILS`): creates the workspace with the creator as OWNER, makes it active and goes straight to Connect Instagram. The first connect renames the account to `@handle`; owners and admins can rename it in Settings.
- One Instagram account per account, enforced in `canConnectInstagramAccount` (reason `one_per_account`). Reconnecting the same Instagram account still works. Accounts that already hold several keep working.
- Server resources (CLI login, env API key, knowledge base, instance-wide diagnostics) stay with the operator's FIRST owned workspace only, so an account the operator sets up for someone else never reads the operator's notes or spends their subscription. `OPENSETTER_OPERATOR_WORKSPACE_IDS` names them explicitly when more should have them.
- Team per account in Settings: invite by email (sent through Resend with the sign-in sender; the link can still be copied), change roles, remove people, revoke invites. Same rules as before: owners and admins manage, only the owner grants or removes admin rights, the owner can't be changed. Accepting an invite opens that account.
- Pending invites are no longer accepted silently on every dashboard load for people who already have an account: they accept with the link (new accounts are still joined on their first sign-in).
- No schema change, no migration.

## 2026-11-16: Unread and unanswered in the inbox (owner request)

The owner asked to see which new messages nobody has opened or answered yet.

- Unread: one shared read point per conversation (`DmConversation.lastReadAt`), like a team inbox, not per user. A thread is unread while a non-deleted inbound message is newer. Opening a thread marks it read up to the newest message from the contact on screen, so a message that lands a moment later stays unread. "Mark as unread" in the thread header clears the read point for everyone and leaves the thread. Unread rows are bold with a purple dot; the Inbox item in the sidebar and the tab bar shows the count for the active account (`/api/inbox/unread-count`, polled every 20 s and refreshed on focus and after a read change).
- Unanswered: the contact wrote after our last outbound message. Any outbound message counts as the answer, including the AI setter, flows and campaigns, because the lead did get a reply. A held AI draft does not count (nothing was sent). This replaces the old "Needs reply" chip, which only looked at the very last message. The row says how long they have been waiting, counted from their first unanswered message. Instagram's 24 h window runs from their newest message: in its last 4 hours the badge turns amber with the time left, after it closes it turns red ("window closed").
- Migration `20261116120000_inbox_read_state` adds the column and marks every existing conversation read at deploy time, so the inbox does not open with hundreds of old unread threads. Unanswered is derived, so it applies to old threads at once.

## 2026-12-30: Connecting Instagram with Unified Login

A client should connect alone in about two minutes, through the same screens Meta sees in App Review.

- Login: Instagram API with Unified Login. Meta recommends it for new apps, people sign in with Instagram or Facebook, and no Facebook Page is needed. The older Instagram Login stays for apps that have it; `META_APP_ID` or `META_LOGIN_CONFIG_ID` switches over. Existing tokens keep working, because the API host follows the token.
- Permissions: `instagram_basic`, `instagram_manage_comments`, `instagram_manage_messages`, `instagram_manage_insights`. The Page permissions are optional: if a configuration contains them, the linked Page is subscribed too.
- "Working" is decided by real events, not by Meta's subscription list: a live comment and a live message since the last connect. Polled comments and messages do not count.
- The login is tied to the workspace, the person and the browser (signed state plus an httpOnly cookie). Error details go to Diagnostics, never into the address bar.
- Disconnect erases the token and keeps flows, chats and statistics. Deleting them is a second action with the typed username. A disconnected account still occupies its place in the workspace and stays reserved for it.
- A reconnect that brings fewer permissions changes nothing, so a working connection cannot be weakened by accident.
- Migration `20261230130000_instagram_connection` only adds columns and one table.
