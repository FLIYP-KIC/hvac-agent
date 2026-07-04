export { countSegments, enforceSendable, MessageTooLongError } from "./segments.js";

/**
 * Minimal Twilio REST send — Messaging Service only, shared infra plumbing
 * (voice-agent and missed-call-textback both send SMS and may not import each
 * other). Opt-out (STOP/HELP) is handled by the Messaging Service itself (A4).
 */
export interface TwilioSendResult {
  sid: string;
  numSegments: number;
}

export async function sendTwilioSms(to: string, body: string): Promise<TwilioSendResult> {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const messagingServiceSid = process.env.TWILIO_MESSAGING_SERVICE_SID;
  if (!accountSid || !authToken || !messagingServiceSid) {
    throw new Error("Twilio env vars missing — see MANUAL_SETUP.md A1/A4");
  }
  const res = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
    {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        To: to,
        MessagingServiceSid: messagingServiceSid,
        Body: body,
      }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Twilio send failed: HTTP ${res.status} ${detail.slice(0, 200)}`);
  }
  const data = (await res.json()) as { sid: string; num_segments?: string };
  return { sid: data.sid, numSegments: Number(data.num_segments ?? "1") };
}
