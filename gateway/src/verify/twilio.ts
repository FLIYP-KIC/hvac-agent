import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Twilio request validation (SECURITY §2): HMAC-SHA1 over the full public URL +
 * form params sorted by key, base64, compared against X-Twilio-Signature.
 * Constant-time compare; any mismatch means the request did not come from Twilio.
 */
export function validateTwilioSignature(
  authToken: string,
  signature: string | undefined,
  url: string,
  params: Record<string, string>,
): boolean {
  if (!signature || !authToken) return false;
  const data =
    url +
    Object.keys(params)
      .sort()
      .map((k) => k + params[k])
      .join("");
  const expected = createHmac("sha1", authToken).update(Buffer.from(data, "utf-8")).digest();
  const provided = Buffer.from(signature, "base64");
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(expected, provided);
}
