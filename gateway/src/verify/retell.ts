import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Retell post-call webhook verification: HMAC-SHA256 of the RAW request body,
 * hex-encoded, against x-retell-signature. If Retell's scheme differs on their
 * current SDK, this is the single function to swap (see MANUAL_SETUP A8) —
 * nothing else in the gateway assumes the algorithm.
 */
export function verifyRetellSignature(
  rawBody: string,
  signature: string | undefined,
  secret: string,
): boolean {
  if (!signature || !secret) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  let provided: Buffer;
  try {
    provided = Buffer.from(signature, "hex");
  } catch {
    return false;
  }
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(expected, provided);
}
