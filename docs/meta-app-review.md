# Meta App Review

Everything for the App Review request of an OpenSetter server that other people connect to. You do not need it for your own accounts or for accounts you added as Instagram testers.

This file describes Unified Login, the login new Meta apps get. For an older app with Instagram Login, the permissions are called `instagram_business_basic`, `instagram_business_manage_comments`, `instagram_business_manage_messages` and `instagram_business_manage_insights`; everything else is the same.

Never put logins, app secrets or tokens in this file or in a screencast. Reviewer credentials belong only in the form in the Meta dashboard.

## What to request

| Permission | Needed for |
| --- | --- |
| `instagram_basic` | Which account is connected, and its posts to choose from |
| `instagram_manage_comments` | Receive comments, answer them publicly |
| `instagram_manage_messages` | Receive and send messages, button taps, story replies, follower check |
| `instagram_manage_insights` | Views, reach and follower numbers |

Request Advanced Access for these four. Remove everything else from the login configuration, above all `instagram_content_publish`, `ads_management` and `ads_read`, which Meta's default configuration contains. OpenSetter does not publish posts and does not touch ads.

`pages_show_list`, `pages_manage_metadata` and `pages_messaging` are **not** requested. Meta does not ask for them with Unified Login. Settle this with the [real test](#the-real-test-before-you-submit) before you submit.

## Before you submit

- The business behind the app is verified.
- App settings, Basic: app icon (1024 x 1024), category, privacy policy `/privacy`, terms `/terms`, data deletion `/data-deletion`, each on your domain.
- The app is published (Live).
- Each permission was used successfully at least once by the app. Running the real test does that.
- The login button is visible to the reviewer: Settings, Connect Instagram.
- The interface is in English, and so is the Meta login window in the recording.

## The real test before you submit

The list of permissions is only certain once real events have arrived. Do this once with a test account whose configuration has the four permissions, and once more after adding the three Page permissions to the configuration and reconnecting. Write down what arrives.

| Test, from a second Instagram account | How you see it worked | Four permissions | Plus three Page permissions |
| --- | --- | --- | --- |
| Comment on a post | Settings: Last live comment is green | | |
| Send a message | Settings: Last live message is green | | |
| Tap a button in a message from a flow | The flow continues with its next step | | |
| Reply to a story | A flow with the trigger "They reply to one of your stories" starts | | |
| Follower check, once following and once not | A flow with the condition "Follows your account" takes the Yes path, then the No path | | |

If every row works without the Page permissions, submit the four. If a row only works with them, add the Page permissions that row needs to the request and record them as well.

Use a second test account that is connected for the first time in each round: a Page subscription from an earlier round stays active and would hide a difference.

## Permission by permission

The texts are ready to paste. Record one screencast per permission, or one recording that shows all of them in this order. No cuts inside a step, mouse pointer visible, captions or a voice in English.

Every screencast starts with the login:

1. Sign in to OpenSetter and open **Settings**.
2. Click **Connect Instagram**. Show Meta's login window, the account and the full permission list, and confirm.
3. Back in OpenSetter, show the username and the checks under **Instagram connection**.

### instagram_basic

**What OpenSetter does with it.** After a business owner signs in, we read the ID, username and name of the professional account they chose. We show it in the app so the owner knows which account their automations belong to. We list the account's own posts and reels so the owner can choose the post an automation reacts to.

**Where in the app.** Settings, Instagram connection (username). Flows, comment trigger, "When someone comments on", "A post or reel" (list of posts).

**Screencast.**

1. The login steps above.
2. Point at the username under Instagram connection.
3. Open **Flows**, click **New flow**, choose the comment trigger, select "A post or reel" and show the list of the account's posts.
4. Select one post.

### instagram_manage_comments

**What OpenSetter does with it.** We receive comments on the connected account's own posts and reels through the `comments` webhook. If a comment contains a word the owner chose, the automation starts. If the owner switched it on, we post one public reply under that comment. We never comment on other accounts' posts.

**Where in the app.** Flows, comment trigger: "When someone comments on", "And the comment has", "Public reply". Settings, Instagram connection: "Last live comment".

**Screencast.**

1. The login steps above.
2. Open the flow, choose "Specific words", enter `LINK`, switch on "Reply under the comment" and enter a reply.
3. Click **Publish**.
4. On a phone with a second Instagram account, comment `LINK` on the post.
5. Show the public reply under the comment on Instagram.
6. Show "Last live comment" in Settings turning green.

### instagram_manage_messages

**What OpenSetter does with it.** When someone comments the chosen word, writes a message, replies to a story or taps a button, we send the answer the owner prepared. The owner reads and answers these conversations in the inbox. If the owner added a "Follows your account" condition, we check whether this person, who has already written to the account, follows it. We only write to people who contacted the account first, and only within the time Instagram allows.

**Where in the app.** Flows (message steps, buttons, conditions), Inbox, DM Logs. Settings, Instagram connection: "Message access in Instagram" and "Last live message".

**Screencast.**

1. The login steps above.
2. In the flow, show the message with a button, the condition "Follows your account" and the two messages behind Yes and No.
3. From the second account, comment `LINK`. Show the message arriving on the phone.
4. Tap the button. Show the next message arriving.
5. Write a message from the second account. Open **Inbox** in OpenSetter, open the conversation, type an answer and send it. Show it arriving on the phone.
6. Open **DM Logs** and show the entry with the status Sent.

### instagram_manage_insights

**What OpenSetter does with it.** We read views, reach, saves, shares and follower numbers of the connected account and its own posts, and show them to the owner, so they see which posts bring conversations. We do not pass them on.

**Where in the app.** Overview.

**Screencast.**

1. The login steps above.
2. Open **Overview** and show views, reach, saves and shares across the posts.
3. Scroll to a single post and to "Followers over time".

## Instructions for the reviewer

Paste this into the form and fill in the parts in brackets. Enter the login data in the dashboard's own fields.

```
OpenSetter answers comments and messages for Instagram business and creator
accounts. The account owner decides what is sent.

1. Open [https://your-domain]/login and sign in with the email and password
   given in this form. No code and no email is needed.
2. Click "Settings" in the left menu. Under "Instagram connection" click
   "Connect Instagram" (or "Reconnect Instagram").
3. Sign in at Meta with an Instagram professional account you control, leave
   all permissions switched on and confirm.
4. You return to Settings. The checks show the account and its permissions.
5. Click "Flows", then the flow "[name of the prepared flow]". Its trigger is
   the word LINK on any post. Click "Publish" if it is not live.
6. From a second Instagram account comment LINK on a post of the connected
   account. You receive a message with a button and a public reply under the
   comment. Tap the button to receive the next message.
7. Write any message from the second account. Open "Inbox" to read and answer
   it.
8. Open "Overview" for the statistics (instagram_manage_insights).
9. To end the access: Settings, "Disconnect", "Disconnect and keep my data".
   To delete everything: "Delete all data of this account", type the
   username, "Delete for good".
```

Before you submit, sign in as the reviewer once in a private window and do all nine steps.

## Data handling, for the questionnaire

- Access tokens are encrypted at rest with AES-256-GCM and never sent to a browser.
- Webhooks are accepted only with a valid signature.
- The app never asks for an Instagram password and does not scrape.
- One private reply per comment, a rate limit per account, no messages to people who did not write or comment first.
- Disconnecting erases the token and ends the notifications. Deleting the data is a separate, confirmed step.
- If the AI setter is used, message texts go to the AI provider the server owner configured. Name that provider in the questionnaire.
