/**
 * A made-up Meta: answers the Graph calls of the Instagram login the way the
 * docs describe, from plain settings a test can change. Never the network.
 */

export const REQUIRED = ["instagram_basic", "instagram_manage_comments", "instagram_manage_messages"];
export const ALL_SCOPES = [...REQUIRED, "instagram_manage_insights"];
export const PAGE_SCOPES = ["pages_show_list", "pages_manage_metadata", "pages_messaging"];

export interface FakeCall {
  method: string;
  path: string;
  query: Record<string, string>;
  token: string | null;
  body: Record<string, unknown> | null;
}

const error = (code: number, message: string, status = 400) =>
  Response.json({ error: { code, message, type: "OAuthException" } }, { status });

export class FakeMeta {
  accounts = [{ id: "17840000000000001", username: "demo.shop" }];
  scopes = [...ALL_SCOPES];
  /** Seconds until tokens end; null means never. */
  tokenLifetime: number | null = 60 * 24 * 3600;
  professional = true;
  messageAccess = true;
  revoked = false;
  canSubscribe = true;
  canRenew = true;
  linkedPage: string | null = null;
  subscriptions = new Map<string, string[]>();
  calls: FakeCall[] = [];
  private issued = 0;

  fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const headers = new Headers(init.headers);
    const token = headers.get("authorization")?.replace(/^Bearer /, "") ?? url.searchParams.get("access_token");
    const path = url.pathname.replace(/^\/v[\d.]+/, "");
    const call: FakeCall = {
      method: init.method ?? "GET",
      path,
      query: Object.fromEntries(url.searchParams),
      token,
      body: typeof init.body === "string" ? JSON.parse(init.body) : null,
    };
    this.calls.push(call);
    if (url.hostname !== "graph.facebook.com") return error(1, `Unexpected host ${url.hostname}`);
    if (path === "/oauth/access_token") return this.token(call);
    if (path === "/debug_token") return this.inspect(call);
    if (this.revoked) return error(190, "Error validating access token");
    if (path === "/me/assigned_instagram_accounts") return Response.json({ data: this.accounts });
    if (path === "/me/accounts") return this.pages();
    return this.node(call);
  };

  private token({ query }: FakeCall): Response {
    if (query.client_secret !== "test-app-secret") return error(1, "Invalid client secret");
    if (query.grant_type === "fb_exchange_token" && !this.canRenew) return error(190, "Session has expired");
    if (query.code === "bad-code") return error(100, "This authorization code has been used");
    this.issued += 1;
    return Response.json({
      access_token: `EAAfake${this.issued}`,
      token_type: "bearer",
      ...(this.tokenLifetime ? { expires_in: this.tokenLifetime } : {}),
    });
  }

  private inspect({ query, token }: FakeCall): Response {
    if (token !== "test-app-id|test-app-secret" && token !== query.input_token) return error(100, "Wrong app");
    return Response.json({
      data: {
        is_valid: !this.revoked,
        app_id: "test-app-id",
        scopes: this.scopes,
        expires_at: this.tokenLifetime ? Math.floor(Date.now() / 1000) + this.tokenLifetime : 0,
      },
    });
  }

  private pages(): Response {
    if (!this.linkedPage) return Response.json({ data: [] });
    return Response.json({
      data: [
        { id: "501", access_token: "EAApage-other" },
        { id: this.linkedPage, access_token: "EAApage", instagram_business_account: { id: this.accounts[0].id } },
      ],
    });
  }

  private node({ method, path, body }: FakeCall): Response {
    const [, id, edge] = path.split("/");
    if (edge === "subscribed_apps") {
      if (method === "GET") {
        const fields = this.subscriptions.get(id);
        return Response.json({ data: fields ? [{ id: "test-app-id", subscribed_fields: fields }] : [] });
      }
      if (method === "DELETE") {
        this.subscriptions.delete(id);
        return Response.json({ success: true });
      }
      if (!this.canSubscribe) return error(200, "Subscription not allowed", 403);
      const fields = body?.subscribed_fields;
      this.subscriptions.set(id, Array.isArray(fields) ? fields : String(fields).split(","));
      return Response.json({ success: true });
    }
    const account = this.accounts.find((item) => item.id === id);
    if (!account) return error(100, "Unsupported get request");
    if (!this.professional) {
      return error(10, "(#10) Access is denied because the instagram account type is not business or creator.");
    }
    if (edge === "conversations") {
      return this.messageAccess
        ? Response.json({ data: [] })
        : error(200, "(#200) The account owner has disabled access to Instagram Direct Messaging Outside of Instagram App.", 403);
    }
    if (edge) return Response.json({ data: [] });
    return Response.json({ id, username: account.username, name: "Demo Shop" });
  }

  called(path: string, method = "GET"): FakeCall[] {
    return this.calls.filter((call) => call.path === path && call.method === method);
  }
}
