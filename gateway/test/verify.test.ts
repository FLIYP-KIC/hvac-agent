import { createHmac } from "node:crypto";
import { describe, expect, test } from "vitest";
import { validateTwilioSignature } from "../src/verify/twilio.js";
import { verifyRetellSignature } from "../src/verify/retell.js";

const AUTH_TOKEN = "test_twilio_auth_token";

/** Reference implementation of Twilio's scheme, per their security docs. */
function twilioSign(url: string, params: Record<string, string>): string {
  const data =
    url +
    Object.keys(params)
      .sort()
      .map((k) => k + params[k])
      .join("");
  return createHmac("sha1", AUTH_TOKEN).update(Buffer.from(data, "utf-8")).digest("base64");
}

describe("validateTwilioSignature (SECURITY §2)", () => {
  const url = "https://gateway.example.com/webhooks/twilio/voice-status";
  const params = { CallSid: "CA123", CallStatus: "no-answer", From: "+16025550100" };

  test("accepts a correctly signed request", () => {
    const sig = twilioSign(url, params);
    expect(validateTwilioSignature(AUTH_TOKEN, sig, url, params)).toBe(true);
  });

  test("rejects a tampered payload (attacker changes the target number)", () => {
    const sig = twilioSign(url, params);
    const tampered = { ...params, From: "+19005559999" };
    expect(validateTwilioSignature(AUTH_TOKEN, sig, url, tampered)).toBe(false);
  });

  test("rejects a missing signature", () => {
    expect(validateTwilioSignature(AUTH_TOKEN, undefined, url, params)).toBe(false);
  });

  test("rejects a signature computed with the wrong token", () => {
    const wrong = createHmac("sha1", "other-token").update(url).digest("base64");
    expect(validateTwilioSignature(AUTH_TOKEN, wrong, url, params)).toBe(false);
  });
});

describe("verifyRetellSignature", () => {
  const secret = "retell_secret";
  const body = JSON.stringify({ event: "call_ended", call: { call_id: "abc" } });

  test("accepts HMAC-SHA256 of the raw body", () => {
    const sig = createHmac("sha256", secret).update(body).digest("hex");
    expect(verifyRetellSignature(body, sig, secret)).toBe(true);
  });

  test("rejects a body altered after signing", () => {
    const sig = createHmac("sha256", secret).update(body).digest("hex");
    expect(verifyRetellSignature(body + " ", sig, secret)).toBe(false);
  });

  test("rejects missing signature/secret", () => {
    expect(verifyRetellSignature(body, undefined, secret)).toBe(false);
    expect(verifyRetellSignature(body, "sig", "")).toBe(false);
  });
});
