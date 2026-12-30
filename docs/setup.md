# Setup

Everything you need to get OpenSetter running end to end, in one place: hosting, the domain, environment variables, and the Meta app. Read it in order. The code deploys in minutes. The Meta side is the part that takes real time, so budget an afternoon the first time.

If you would rather have an AI assistant drive most of this, skip to [Set it up with an AI assistant](#set-it-up-with-an-ai-assistant) at the end and come back here when it asks for specifics.

## How it is built

OpenSetter is two processes and two datastores.

- Web app and API: Next.js. Serves the dashboard, the OAuth callback, and the incoming webhook. Runs well on Vercel.
- Worker: a long-running Node process (`npm run worker`) that consumes the send queue and runs the polling reconciler. It cannot run on Vercel, because serverless functions are short-lived and a queue consumer has to stay up. Railway, Render, Fly, or any always-on box works.
- PostgreSQL: campaigns, logs, accounts, sessions.
- Redis: the BullMQ send queue and the per-account rate limiter.

The web app and the worker must share the same `DATABASE_URL`, the same `REDIS_URL`, and the same `ENCRYPTION_KEY`. The web app writes an encrypted Instagram token; the worker decrypts it to send. Different keys mean every send fails to decrypt.

## What you need first

- A Facebook account. Meta developer registration is built on it. There is no Instagram-only path.
- An Instagram Business or Creator account. A personal account cannot be connected. Switch it in the Instagram app under Settings, Account type, if needed.
- A [Resend](https://resend.com) account for login emails, with a verified sender domain. Login is email magic links only, so without this nobody can sign in.
- Somewhere to host. The recommended setup, used throughout this guide, is Vercel for the web app and Railway for the worker plus Postgres and Redis. Both have free tiers that are enough to run this for a single account.

## Hosting and your domain

You do not need to buy a domain. Deploying the web app to Vercel gives you a free public URL like `your-app.vercel.app`, and that URL is what everything else points at: `NEXTAUTH_URL`, the Meta OAuth redirect, and the Meta webhook callback all use it. If you want a custom domain later you can add one, but it is optional and you can launch without it.

Recommended split:

- Web app: Vercel. You get `your-app.vercel.app` for free on deploy.
- Worker, Postgres, Redis: Railway.

Do Railway first, because Vercel needs the database URLs from it.

### Step 1: Railway (Postgres, Redis, worker)

1. Create a Railway account and a New Project.
2. In the project, click New, then Database, then Add PostgreSQL.
3. Click New, then Database, then Add Redis.
4. Add the worker: click New, then GitHub Repo, and select your fork of this repo. Railway detects the Node app.
5. Open the worker service's Settings and set the Build Command and Start Command:
   ```
   Build Command:  npm run db:generate
   Start Command:  npm run worker
   ```
   The worker only needs the generated Prisma client, not `next build`. Do not leave the build as the default `npm run build`: it runs `next build` needlessly, and any build step that reaches the database (like `prisma migrate deploy`) fails here, because the worker cannot connect to Postgres at build time. Migrations are applied by the web app's `vercel-build` (Step 3) and by the manual `db:migrate` below, never by the worker.
6. Open the worker service's Variables and add all the environment variables from the [table below](#environment-variables). For the worker, use Railway's internal database and Redis hostnames (they look like `postgres.railway.internal` and `redis.railway.internal`); inside Railway's network they are faster and free of egress. `NEXTAUTH_URL` is your Vercel domain. `ENCRYPTION_KEY` must be the exact same value you will use on Vercel.

Getting the connection URLs. Open the Postgres service, then its Variables or Connect tab. You will see two URLs:

| Variable | Host | Use it for |
| --- | --- | --- |
| `DATABASE_URL` | `postgres.railway.internal` | the Railway worker only |
| `DATABASE_PUBLIC_URL` | `*.proxy.rlwy.net` | Vercel, and running migrations from your machine |

Redis is the same: `REDIS_URL` (internal) for the worker, `REDIS_PUBLIC_URL` (public proxy) for Vercel.

Vercel runs outside Railway's private network, so if you give Vercel an internal `*.railway.internal` URL it will hang and time out. Always give Vercel the public URLs.

### Step 2: Migrate the production database

Run once from your machine, using the public Postgres URL:

```bash
DATABASE_URL="postgresql://...proxy.rlwy.net.../railway" npm run db:migrate
```

### Step 3: Vercel (web app, and your domain)

1. Create a Vercel account and Add New Project, importing your fork. It auto-detects Next.js.
2. Under the project's Settings, then Environment Variables, add every variable from the [table below](#environment-variables). Use these values:
   - `NEXTAUTH_URL`: your Vercel domain, for example `https://your-app.vercel.app`. This is the free domain Vercel assigns on deploy.
   - `DATABASE_URL` and `REDIS_URL`: the public Railway URLs (`DATABASE_PUBLIC_URL` and `REDIS_PUBLIC_URL` from Railway).
   - `ENCRYPTION_KEY`: the exact same value as on the worker.
3. Deploy. The build runs `prisma generate` before `next build`, so the Prisma client is generated even though it is gitignored.
4. The daily token-refresh cron is wired up in `vercel.json`.

Note on crons: Vercel's free plan allows each cron to run at most once per day. The repo's crons are set to daily for that reason. The comment polling reconciler does not use a Vercel cron; it runs inside the Railway worker on its own interval, so the free plan is not a constraint there.

Optional custom domain: if you want `opensetter.yoursite.com` instead of the Vercel URL, add it in Vercel under Domains and make it primary. Then update `NEXTAUTH_URL` and the two Meta URLs (Step 6 and Step 7 below) to the new domain, and update the worker's `NEXTAUTH_URL` too, or tracked links in DMs will point at the old domain.

## Environment variables

Copy `.env.example` to `.env` for local work, or set these in Vercel and Railway for hosting.

| Variable | What it is |
| --- | --- |
| `NEXTAUTH_URL` | Your public URL. Your Vercel domain in production, your tunnel URL locally. |
| `NEXTAUTH_SECRET` | Random secret. `openssl rand -base64 32` |
| `CRON_SECRET` | Random secret protecting the token-refresh cron. |
| `ENCRYPTION_KEY` | 32-byte hex. `openssl rand -hex 32`. Encrypts Instagram tokens. Identical across web and worker. |
| `DATABASE_URL` | PostgreSQL connection string. Public Railway URL on Vercel; internal on the worker. |
| `REDIS_URL` | Redis connection string. Must support blocking commands, so an HTTP-only Redis will not work with BullMQ. |
| `RESEND_API_KEY` | Resend key. Login is email magic links only, so without this nobody can sign in. |
| `EMAIL_FROM` | A sender on a domain you verified in Resend. The placeholder will not deliver. |
| `META_GRAPH_API_VERSION` | Graph API version, for example `v25.0`. |
| `META_APP_ID` | From the Meta app, see Step 5. |
| `META_LOGIN_CONFIG_ID` | The login configuration of the Meta app, see Step 5. |
| `FACEBOOK_APP_SECRET` | From the Meta app, see Step 5. |
| `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` | Only for [older Meta apps](#older-meta-apps-instagram-login). |
| `WEBHOOK_VERIFY_TOKEN` | Any random string. You paste the same value into Meta's webhook config. |

`ENCRYPTION_KEY` must be exactly 64 hex characters or the app throws on boot.

Optional, for tuning the polling reconciler (defaults are fine to start):

| Variable | Default | What it does |
| --- | --- | --- |
| `COMMENT_POLL_INTERVAL_MS` | `300000` | How often the worker sweeps for missed comments (5 min). |
| `COMMENT_POLL_MAX_PER_SWEEP` | `30` | Max new comments each campaign acts on per sweep. Keep it conservative; higher gets closer to Instagram's rate limits. |
| `COMMENT_POLL_LOOKBACK_HOURS` | `72` | How far back a sweep considers comments. |

## The Meta app

This is the slow part. The code works out of the box; getting Meta to send you comment events is where people lose an afternoon. Every step here exists because skipping it breaks something later. Have your Vercel domain from Step 3 ready, you will paste it in a few times.

OpenSetter supports two Meta logins and picks one from the environment:

- **Unified Login** ("Instagram API with Unified login"), for every new Meta app. Used as soon as `META_APP_ID` or `META_LOGIN_CONFIG_ID` is set. People sign in with Instagram or Facebook and need no Facebook Page. Steps 4 to 9 describe it.
- **Instagram Login**, for older Meta apps that still have it. Used when neither is set. See [Older Meta apps](#older-meta-apps-instagram-login).

A Meta app can use only one of the two. Accounts that are already connected keep working when you switch; only new logins use the new way.

Everything you have to paste into the dashboard is also shown in OpenSetter itself: sign in as an operator (`OPENSETTER_OPERATOR_EMAILS`), open Settings, then **Meta app setup** under Instagram connection. It also names variables that are still missing.

### Step 4: Create the Meta app

Go to [developers.facebook.com/apps](https://developers.facebook.com/apps) and create an app.

- Business portfolio: connect the app to yours. Unified Login needs one, and App Review needs it verified.
- Contact email: one you actually check.
- Use case: filter to All, then choose **Manage messaging & content on Instagram**. Do not add "Create & manage ads with Marketing API".

### Step 5: Create the login configuration

In the app, open Use cases, then Customize next to the Instagram use case, then **API setup with Unified login**.

1. Create a new configuration. It has to be compatible with Instagram login, so start it from this page and not from the general Facebook Login for Business menu.
2. Access token: **System user access token**. Expiry: either 60 days or never. OpenSetter renews 60-day tokens by itself.
3. Permissions: keep exactly these and remove everything else. Meta's default also contains publishing and ads permissions, which OpenSetter does not use.

   ```
   instagram_basic
   instagram_manage_comments
   instagram_manage_messages
   instagram_manage_insights
   ```

4. Save, and copy the configuration ID.

Then set the variables, on the web app and on the worker:

| Environment variable | Where it lives |
| --- | --- |
| `META_APP_ID` | App settings, Basic, App ID |
| `FACEBOOK_APP_SECRET` | App settings, Basic, App secret, click Show |
| `META_LOGIN_CONFIG_ID` | The configuration ID from above |

Leave "Require App Secret" under App settings, Advanced switched off. OpenSetter does not send that proof, and every call would fail.

`pages_show_list`, `pages_manage_metadata` and `pages_messaging` are not needed according to Meta. If live messages do not arrive for an account although everything else is green, add them to the configuration and reconnect: OpenSetter then also subscribes the Facebook Page linked to the account.

Moving from another Meta app? Put the old app's secrets in `META_APP_SECRETS_PREVIOUS` (comma-separated). Connected accounts keep receiving events through the old app until they reconnect.

### Step 6: Register the redirect URL

On the same page, under the login settings, add the redirect URL exactly, using your domain:

```
https://your-app.vercel.app/api/instagram/callback
```

No trailing slash. OpenSetter builds it from `NEXTAUTH_URL`, so both have to use the same domain. You can register more than one, which is useful when you change domains later.

### Step 7: Configure the webhook

On the same page, find Configure webhooks.

- Callback URL: `https://your-app.vercel.app/api/webhook`
- Verify token: the value of `WEBHOOK_VERIFY_TOKEN` from your environment
- Click Verify and save. It should succeed immediately. If the button is greyed out, paste the token again.
- Subscribe to `comments`, `messages`, `messaging_postbacks` and `messaging_seen`. For the AI setter also switch on `message_echoes` if the list offers it.

The Test button next to a field only previews the sample. Send to My Server posts it to your endpoint, and a row appears in the `WebhookEvent` table. The connection check does not count these samples.

If your primary domain changes, update this URL. A non-primary domain answers with a redirect, which Meta does not follow reliably, so events silently stop.

### Step 8: Add testers, until App Review is done

In development, only accounts with a role on your app can connect, including your own.

1. In the dashboard open App roles, then Roles, and add the exact Instagram username as an **Instagram tester**.
2. As that account, open Instagram, Settings and activity, Apps and websites, Tester invites, and accept.

Until the invite is accepted, the login ends with "Meta did not allow this account". Meta's generated test users do not work with Unified Login.

### Step 9: Publish the app

Real comments are only delivered when the app is Live. In development only the console's own test arrives. This is the most common reason for "I set everything up and nothing happens."

Set the privacy policy, terms and data deletion URLs under App settings, Basic, then publish. OpenSetter ships these pages:

```
https://your-app.vercel.app/privacy
https://your-app.vercel.app/data-deletion
https://your-app.vercel.app/terms
```

Meta also requires Advanced Access for the `comments` events of accounts without a role on your app. That is what [App Review](meta-app-review.md) is for.

### Older Meta apps: Instagram Login

If your app has "API setup with Instagram login" and works, leave `META_APP_ID` and `META_LOGIN_CONFIG_ID` empty and nothing changes.

| Environment variable | Where it lives |
| --- | --- |
| `INSTAGRAM_APP_ID` | Instagram, API setup with Instagram login. Not the App ID from the Basic page |
| `INSTAGRAM_APP_SECRET` | Same page, click Show |
| `FACEBOOK_APP_SECRET` | App settings, Basic, App secret |

The redirect URL goes to Set up Instagram business login, Business login settings, OAuth redirect URIs. Webhook, testers and publishing are the same as above. Signatures are checked against both secrets, so set both.

### Is it really working?

Settings, Instagram connection shows each point in plain words. The label says **Working** only after a live comment and a live message have arrived since the last connect. Meta's subscription list can say yes while nothing is delivered, so OpenSetter does not rely on it.

Accounts connected before this check existed show "Test open" until their next live comment and message. They keep working meanwhile.

The daily cron `/api/cron/refresh-tokens` renews access ten days before it ends. If that fails, a warning appears on every page for that account's team, and the operator gets an [alert](operations.md). Tokens you created by hand in the Business Manager cannot be renewed: choose "never" as their expiry.

### The account ID trap (informational)

You do not have to do anything here; OpenSetter handles it. It is worth understanding because it is invisible when it goes wrong.

With Instagram Login, Meta's `/me` returns two IDs. The `id` field is app-scoped. The `user_id` field is the Instagram professional account ID. Webhooks put `user_id` in `entry.id`, and the messaging API keys off `user_id` too. OpenSetter stores `user_id`, so a fresh connection matches correctly. Unified Login only has the one ID.

## Test it end to end

1. Make sure the account is a tester and has accepted the invite (Step 8), and the app is published (Step 9).
2. Connect it: Settings, Connect Instagram. Then do the live test shown there. The client version of these steps is [connect-instagram.md](connect-instagram.md).
3. Create a campaign on one of your posts with a keyword like `TEST`.
4. From a different Instagram account, comment `TEST` on that post. It must be a different account, because OpenSetter ignores your own comments on purpose.
5. Watch for the DM. If nothing arrives, check the DM Logs page and `/api/health`.

Hit `/api/health` any time. It reports the database, Redis, queue, and worker heartbeat. If `worker.healthy` is false, the worker is not running or cannot reach Redis, and no DM will send even though webhooks are being received.

If you want to inspect where a comment stopped, the Postgres tables tell you: `WebhookEvent` for delivery, `DmLog` for send status and errors, `OperationalEvent` for worker crashes and the polling reconciler's sweep logs.

## Local development

You need Postgres and Redis. The included `docker-compose.yml` starts both:

```bash
docker-compose up -d
npm run db:generate
npm run db:migrate
```

Or install them natively (macOS):

```bash
brew install postgresql@16 redis
brew services start postgresql@16
brew services start redis
createdb opensetter
```

Then set `DATABASE_URL` to match your local user, for example `postgresql://YOUR_USER@localhost:5432/opensetter`.

Run the two processes in separate terminals:

```bash
npm run dev
npm run worker
```

For Meta to reach your local webhook, run a tunnel and point `NEXTAUTH_URL` and the Meta webhook and redirect URLs at the tunnel:

```bash
ngrok http 3000
```

## Set it up with an AI assistant

If you run an AI coding assistant like Claude Code or Cursor, it can drive most of this for you. Open a clone of this repo inside your assistant and paste the prompt below. Give it your keys as it asks for them.

A word of caution: the assistant will need real secrets to finish (Meta app secrets, a Resend key, database URLs). Only paste those into a tool and environment you trust, and rotate them afterward if you are unsure.

```
You are helping me self-host OpenSetter, an open source Instagram comment-to-DM
automation tool, in this repository. Read README.md and docs/setup.md first, then
help me get it running end to end.

My goal: <describe it. For example: run it for my own Instagram account only,
or host it for other people to sign up.>

Work through this in order and stop to ask me whenever you need a value or an
action only I can do:

1. Local or hosted. Ask me which I want. If hosted, we use Vercel for the web
   app (its domain becomes my public URL) and Railway for the worker plus
   Postgres and Redis. If local, we use docker-compose and a tunnel.

2. Datastores. Help me get a Postgres and a Redis running, then run the Prisma
   migration against them.

3. Environment. Generate NEXTAUTH_SECRET, CRON_SECRET, ENCRYPTION_KEY, and
   WEBHOOK_VERIFY_TOKEN for me. Ask me for my Resend API key and a verified
   sender address, and for the three Meta values once I create the app. Make
   sure ENCRYPTION_KEY is identical on the web app and the worker.

4. Deploy both processes and confirm /api/health returns ok with the worker
   healthy.

5. Meta app. Walk me through the Meta app section of docs/setup.md one step at a
   time. This is the slow part. Tell me exactly what to click and what to paste,
   using my Vercel domain for the OAuth redirect and webhook. Remember the
   account ID trap (store user_id, not id) and that the app must be published
   for real webhooks to arrive.

6. Test. Have me create a campaign and comment a keyword from a second account,
   then confirm the DM sent by checking the DmLog table and the DM Logs page.

Rules for you:
- Never invent Meta dashboard steps. If a screen does not match the guide, ask
  me to screenshot it.
- Diagnose failures by querying the Postgres tables directly: WebhookEvent for
  delivery, DmLog for send status, OperationalEvent for worker errors. This is
  faster than logs.
- Remind me to rotate any secret I paste to you before real use.

Start by reading the docs, then ask me question 1.
```

By the end, `/api/health` returns `status: ok` with `worker.healthy: true`, and a comment with your keyword from a second account produces a `SENT` row in the DM logs. If you get there, you are done.

## Letting other people use your instance

Everything above is enough to run OpenSetter for your own accounts, or a handful of accounts you add as testers. No App Review needed.

For a stranger to connect their own Instagram to your hosted instance, Meta requires App Review granting Advanced Access on the messaging and comments permissions. That means:

- A screencast of the full flow working, recorded on real accounts in one take.
- A written justification for each permission. Texts, screencast scripts and reviewer instructions are in [meta-app-review.md](meta-app-review.md).
- Business verification, which asks for a document proving a legal business entity: a business registration or license, articles of incorporation, a business tax document, or a business bank statement.

Meta scrutinizes automated-DM apps and often rejects the first submission, so budget for a resubmit. If you do not have a registered business, most self-hosters skip this entirely by running their own instance for their own account, which never needs review.

## Security notes

- `.env` is gitignored. Keep it that way.
- Rotate any secret that has been pasted anywhere it could be logged, including a chat with an AI assistant.
- Instagram tokens are encrypted at rest with `ENCRYPTION_KEY`. Losing or changing it means every connected account has to reconnect.
