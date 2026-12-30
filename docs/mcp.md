# Connect to Claude (MCP server)

OpenSetter has a built-in MCP server. Connect your account to Claude and
say what should happen, for example:

> When someone comments GUIDE on my newest reel, reply publicly, send the
> PDF by DM and ask for the email.

Claude builds the whole flow, checks it against the editor's rules and
gives you the link to open it. The flow is a **draft**. It reaches nobody
until you activate it.

The address is your own domain plus `/mcp`:

```
https://your-domain.example/mcp
```

You find it with a copy button under **Settings > Connect to Claude**
(owners and admins).

## Connect

### Claude on the web and desktop

1. Open **Customize > Connectors** and choose **Add custom connector**.
2. Paste the address and add it.
3. Sign in to OpenSetter, pick the account and choose **Allow**.

On Team and Enterprise plans an owner adds the connector first, under
**Organization settings > Connectors**.

Claude calls the address from the internet, so it must be public `https`.
A copy on `localhost` only works with Claude Code.

### Claude Code

```bash
claude mcp add --transport http opensetter https://your-domain.example/mcp
```

Run `/mcp` inside Claude Code to sign in. Or skip the sign-in with an API
key from **Settings > Integrations**:

```bash
claude mcp add --transport http opensetter https://your-domain.example/mcp \
  --header "Authorization: Bearer os_..."
```

Other MCP clients that can send a header work the same way.

## What it may do

Each connection and each key belongs to exactly one account.

| Permission | Allows | Given |
|---|---|---|
| Read | Flows, contacts, conversations, stats, files, recent posts | Always |
| Drafts | Create, copy and edit flows that are not live, add files, tag contacts | Always |
| Live actions | Activate, pause and start flows, change a live flow | Only when you tick it |

You tick live actions on the consent page or when you create an API key.
A connection keeps what it got. To change it, revoke it and connect again.

**API keys made before this version** have no live actions in `/mcp`.
They can now read data and write drafts there, which includes reading
conversations. Revoke keys you no longer trust with that.

The tick only limits `/mcp`. In `/api/v1` nothing changed: **every** key can
start a live flow for a contact there. If an agent can run commands or call
any URL, connect it by sign-in instead of giving it a key.

A flow that people are still inside also needs live actions, even when it
is paused, because they finish it with its current steps. The same goes for
a tag or custom field that a live flow reads (in a condition or as
`{{field.name}}`), because it changes what the person receives.

There is no tool for sending a single message.

## Tools

| Tool | What it does | Permission |
|---|---|---|
| `get_flow_guide` | The flow format: triggers, steps, limits, examples | Read |
| `list_flows`, `get_flow` | Flows with status, steps and problems | Read |
| `validate_flow` | Checks a flow without saving it | Read |
| `get_flow_stats` | Runs, sends, taps and answers per step | Read |
| `list_accounts` | Connected Instagram accounts, never tokens | Read |
| `list_recent_posts` | Newest posts and reels, for comment triggers | Read |
| `list_media` | Uploaded files | Read |
| `list_tags_and_fields` | Tags and custom fields in use | Read |
| `list_contacts`, `list_conversations`, `get_conversation` | Contacts and chats | Read |
| `get_stats` | Basic numbers of an account | Read |
| `create_flow`, `duplicate_flow` | A new draft | Drafts |
| `update_flow` | Edits a flow; refuses if it changed since it was read | Drafts |
| `add_media_from_url` | Adds a file from a public `https` link, same rules as an upload | Drafts |
| `update_contact` | Tags and custom fields of a contact | Drafts |
| `activate_flow`, `pause_flow` | Puts a flow live or pauses it | Live actions |
| `start_flow_for_contact` | Sends a live flow to one contact | Live actions |

Good to know:

- After a comment, Instagram allows only **one** message until the person
  taps a button or replies. The guide teaches this and flows that break it
  get a warning.
- `start_flow_for_contact` keeps Instagram's 24 hour window and the hourly
  send limit of the account.
- Chats and contacts come from your own database. The only request to
  Meta is the short list of recent posts, at most 10 times a minute.
- `update_contact` fires the webhooks you set up for contact changes. If
  one of your automations sends messages on a new tag, it will do so here
  too.
- Header values of webhook actions are shown as `(hidden)`, never in clear
  text.
- Texts from Instagram are marked as data, so that Claude does not follow
  instructions in them. No marking is perfect. Read a flow before you
  activate it, and give live actions only where you need them.

## End a connection

**Settings > Connect to Claude** lists active connections with a Revoke
button. It works at once. A connection also ends when the person who made
it is removed or no longer owner or admin, or changes their password. API keys are
revoked under **Settings > Integrations**.

## For operators

- Run the database migration (`npm run db:migrate`). It adds two tables
  and one column and changes no existing data.
- `NEXTAUTH_URL` must be the public address. It becomes the address people
  paste, and sign-in only works when both are the same.
- A proxy in front of the app has to pass on `/mcp`, `/oauth/`,
  `/api/oauth/` and `/.well-known/`.
- Sign-ins may return to Claude or to an app on the person's own computer.
  To allow another hosted MCP client, add its host to
  `MCP_OAUTH_CLIENT_HOSTS` (comma separated).
- Limits: 60 requests a minute per connection or key, 100 new files a day
  per account.

How the sign-in works: OAuth 2.1 with PKCE (S256), protected resource
metadata (RFC 9728), authorization server metadata (RFC 8414), client ID
metadata documents and dynamic registration (RFC 7591). Access tokens last
one hour, refresh tokens 60 days and change on every use. Only hashes are
stored.

## Tests against a database

`__tests__/mcp-isolation.db.test.ts` calls every tool with ids of a
foreign account. It needs a scratch database with the migrations applied
and is skipped without one:

```bash
ISOLATION_DATABASE_URL=postgresql://... npx vitest run __tests__/mcp-isolation.db.test.ts
```
