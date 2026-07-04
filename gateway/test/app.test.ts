import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, test } from "vitest";
import { createGateway, type GatewayDeps } from "../src/app.js";

const BASE = "https://gateway.example.com";
const TWILIO_TOKEN = "test_twilio_auth_token";
const RETELL_SECRET = "retell_secret";
const FN_SECRET = "calendar_fn_secret";

function twilioSign(url: string, params: Record<string, string>): string {
  const data =
    url +
    Object.keys(params)
      .sort()
      .map((k) => k + params[k])
      .join("");
  return createHmac("sha1", TWILIO_TOKEN).update(Buffer.from(data, "utf-8")).digest("base64");
}

function form(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}

interface Captured {
  triggered: Array<{ task: string; payload: unknown }>;
  opsEvents: Array<{ severity: string; kind: string }>;
}

function makeDeps(): { deps: GatewayDeps; captured: Captured } {
  const captured: Captured = { triggered: [], opsEvents: [] };
  const deps: GatewayDeps = {
    publicBaseUrl: BASE,
    twilioAuthToken: TWILIO_TOKEN,
    retellWebhookSecret: RETELL_SECRET,
    calendarFnSecret: FN_SECRET,
    trigger: async (task, payload) => {
      captured.triggered.push({ task, payload });
    },
    logOpsEvent: async (severity, kind) => {
      captured.opsEvents.push({ severity, kind });
    },
    checkAvailability: async (toNumber) => ({
      clientFound: toNumber === "+16025550199",
      slots: [
        {
          start: "2026-07-06T14:00:00.000Z",
          end: "2026-07-06T15:00:00.000Z",
          techCalendarId: "cal-1",
          label: "Mon 7-8am",
        },
      ],
    }),
  };
  return { deps, captured };
}

describe("gateway routes (S6)", () => {
  let app: ReturnType<typeof createGateway>;
  let captured: Captured;

  beforeEach(() => {
    const made = makeDeps();
    captured = made.captured;
    app = createGateway(made.deps);
  });

  test("GET /health responds 200", async () => {
    const res = await app.request(`${BASE}/health`);
    expect(res.status).toBe(200);
  });

  test("voice-status with a valid signature and no-answer triggers on-missed-call", async () => {
    const url = `${BASE}/webhooks/twilio/voice-status`;
    const params = {
      CallSid: "CA100",
      CallStatus: "no-answer",
      From: "+16025550100",
      To: "+16025550199",
    };
    const res = await app.request(url, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-twilio-signature": twilioSign(url, params),
      },
      body: form(params),
    });
    expect(res.status).toBe(200);
    expect(captured.triggered).toEqual([
      { task: "on-missed-call", payload: expect.objectContaining({ callSid: "CA100" }) },
    ]);
  });

  test("voice-status 'completed' is acknowledged but triggers nothing", async () => {
    const url = `${BASE}/webhooks/twilio/voice-status`;
    const params = { CallSid: "CA101", CallStatus: "completed", From: "+1", To: "+2" };
    const res = await app.request(url, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-twilio-signature": twilioSign(url, params),
      },
      body: form(params),
    });
    expect(res.status).toBe(200);
    expect(captured.triggered.length).toBe(0);
  });

  test("forged voice-status (bad signature) → 403, ops event, NO task fired — the SMS-pumping front door stays shut", async () => {
    const url = `${BASE}/webhooks/twilio/voice-status`;
    const params = { CallSid: "CA102", CallStatus: "no-answer", From: "+19005551234", To: "+2" };
    const res = await app.request(url, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-twilio-signature": "forged",
      },
      body: form(params),
    });
    expect(res.status).toBe(403);
    expect(captured.triggered.length).toBe(0);
    expect(captured.opsEvents).toContainEqual(
      expect.objectContaining({ severity: "security", kind: "webhook.bad_signature" }),
    );
  });

  test("inbound SMS with valid signature triggers on-sms-reply", async () => {
    const url = `${BASE}/webhooks/twilio/sms`;
    const params = {
      MessageSid: "SM1",
      From: "+16025550100",
      To: "+16025550199",
      Body: "AC not cooling",
    };
    const res = await app.request(url, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-twilio-signature": twilioSign(url, params),
      },
      body: form(params),
    });
    expect(res.status).toBe(200);
    expect(captured.triggered[0]).toEqual({
      task: "on-sms-reply",
      payload: expect.objectContaining({ body: "AC not cooling", messageSid: "SM1" }),
    });
  });

  test("retell call-completed verifies the raw-body signature", async () => {
    const body = JSON.stringify({ event: "call_ended", call: { call_id: "rc1" } });
    const sig = createHmac("sha256", RETELL_SECRET).update(body).digest("hex");
    const res = await app.request(`${BASE}/webhooks/retell/call-completed`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-retell-signature": sig },
      body,
    });
    expect(res.status).toBe(200);
    expect(captured.triggered[0]!.task).toBe("on-call-completed");
  });

  test("retell webhook with bad signature → 403, nothing fired", async () => {
    const body = JSON.stringify({ event: "call_ended", call: { call_id: "rc2" } });
    const res = await app.request(`${BASE}/webhooks/retell/call-completed`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-retell-signature": "nope" },
      body,
    });
    expect(res.status).toBe(403);
    expect(captured.triggered.length).toBe(0);
  });

  test("mid-call availability function requires the shared secret (SECURITY §1.4)", async () => {
    const res = await app.request(`${BASE}/functions/check-availability`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer wrong" },
      body: JSON.stringify({ to_number: "+16025550199" }),
    });
    expect(res.status).toBe(401);
  });

  test("mid-call availability resolves the client from the call's own number — the model supplies no ids", async () => {
    const res = await app.request(`${BASE}/functions/check-availability`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${FN_SECRET}`,
      },
      body: JSON.stringify({ to_number: "+16025550199", client_id: "attacker-chosen-id" }),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.slots.length).toBe(1);
    expect(data.slots[0].label).toBe("Mon 7-8am");
  });

  test("DR ping (Stage B outage path) triggers on-missed-call with source=dr", async () => {
    const url = `${BASE}/webhooks/dr-ping`;
    const params = { CallSid: "CA200", From: "+16025550100", To: "+16025550199" };
    const res = await app.request(url, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-twilio-signature": twilioSign(url, params),
      },
      body: form(params),
    });
    expect(res.status).toBe(200);
    expect(captured.triggered[0]).toEqual({
      task: "on-missed-call",
      payload: expect.objectContaining({ callSid: "CA200", source: "dr" }),
    });
  });
});
