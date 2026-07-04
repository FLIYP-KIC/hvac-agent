import { Hono } from "hono";
import { validateTwilioSignature } from "./verify/twilio.js";
import { verifyRetellSignature } from "./verify/retell.js";

/**
 * The single webhook ingress (S6). Signature validation happens HERE, before
 * anything else runs (SECURITY §2) — tasks can assume authenticated input.
 * All effects are injected so the app is a pure routing/verification layer.
 */
export interface GatewayDeps {
  /** Public base URL Twilio signs against (GATEWAY_BASE_URL). */
  publicBaseUrl: string;
  twilioAuthToken: string;
  retellWebhookSecret: string;
  calendarFnSecret: string;
  /** Fire a Trigger.dev task. Production wires tasks.trigger(). */
  trigger: (task: string, payload: unknown) => Promise<void>;
  logOpsEvent: (
    severity: "info" | "warn" | "error" | "security",
    kind: string,
    detail?: unknown,
  ) => Promise<void>;
  /**
   * Mid-call availability, resolved by the CALLED number — never by ids from
   * the model (SECURITY §1.4). Production wires shared/calendar + ops-db.
   */
  checkAvailability: (toNumber: string) => Promise<{
    clientFound: boolean;
    slots: Array<{ start: string; end: string; techCalendarId: string; label: string }>;
  }>;
}

const MISSED_STATUSES = new Set(["no-answer", "busy", "failed"]);

export function createGateway(deps: GatewayDeps) {
  const app = new Hono();

  app.get("/health", (c) => c.json({ ok: true }));

  /** Parse a Twilio form POST and validate its signature against the public URL. */
  async function readTwilioForm(
    c: Parameters<Parameters<typeof app.post>[1]>[0],
    path: string,
  ): Promise<Record<string, string> | null> {
    const bodyText = await c.req.text();
    const params = Object.fromEntries(new URLSearchParams(bodyText));
    const ok = validateTwilioSignature(
      deps.twilioAuthToken,
      c.req.header("x-twilio-signature"),
      `${deps.publicBaseUrl}${path}`,
      params,
    );
    if (!ok) {
      await deps.logOpsEvent("security", "webhook.bad_signature", { path });
      return null;
    }
    return params;
  }

  app.post("/webhooks/twilio/voice-status", async (c) => {
    const params = await readTwilioForm(c, "/webhooks/twilio/voice-status");
    if (!params) return c.text("invalid signature", 403);
    const status = params.CallStatus ?? "";
    if (MISSED_STATUSES.has(status)) {
      await deps.trigger("on-missed-call", {
        callSid: params.CallSid,
        from: params.From,
        to: params.To,
        callStatus: status,
        source: "dial-status",
      });
    }
    return c.text("ok");
  });

  app.post("/webhooks/twilio/sms", async (c) => {
    const params = await readTwilioForm(c, "/webhooks/twilio/sms");
    if (!params) return c.text("invalid signature", 403);
    await deps.trigger("on-sms-reply", {
      messageSid: params.MessageSid,
      from: params.From,
      to: params.To,
      body: params.Body ?? "",
    });
    // Empty TwiML response — replies are sent asynchronously by the task.
    return c.text("<Response></Response>", 200, { "content-type": "text/xml" });
  });

  /** Stage B: trunk Disaster Recovery URL pinged this — Retell missed the call (D3/D13). */
  app.post("/webhooks/dr-ping", async (c) => {
    const params = await readTwilioForm(c, "/webhooks/dr-ping");
    if (!params) return c.text("invalid signature", 403);
    await deps.trigger("on-missed-call", {
      callSid: params.CallSid,
      from: params.From,
      to: params.To,
      callStatus: "dr-fallback",
      source: "dr",
    });
    return c.text("ok");
  });

  app.post("/webhooks/retell/call-completed", async (c) => {
    const rawBody = await c.req.text();
    const ok = verifyRetellSignature(
      rawBody,
      c.req.header("x-retell-signature"),
      deps.retellWebhookSecret,
    );
    if (!ok) {
      await deps.logOpsEvent("security", "webhook.bad_signature", {
        path: "/webhooks/retell/call-completed",
      });
      return c.text("invalid signature", 403);
    }
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      await deps.logOpsEvent("error", "webhook.malformed_payload", { source: "retell" });
      return c.text("malformed", 400);
    }
    await deps.trigger("on-call-completed", payload);
    return c.text("ok");
  });

  app.post("/functions/check-availability", async (c) => {
    const auth = c.req.header("authorization") ?? "";
    if (auth !== `Bearer ${deps.calendarFnSecret}`) {
      await deps.logOpsEvent("security", "function.bad_auth", {});
      return c.text("unauthorized", 401);
    }
    const body = await c.req.json().catch(() => ({}));
    // Client resolution uses the CALLED number from Retell's call context only.
    // Any client_id/other ids in the body are attacker-reachable via the model
    // and are deliberately ignored (SECURITY §1.4).
    const toNumber = typeof body.to_number === "string" ? body.to_number : "";
    const result = await deps.checkAvailability(toNumber);
    if (!result.clientFound) return c.json({ slots: [] }, 404);
    return c.json({ slots: result.slots });
  });

  return app;
}
