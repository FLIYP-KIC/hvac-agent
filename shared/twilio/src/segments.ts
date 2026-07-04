/**
 * SMS segment math (text-back TASKS §4.2) — shared SMS plumbing: both systems
 * send SMS and meter segments (D11), and they may not import each other.
 * GSM-7 messages: 160 chars = 1 segment, then 153/segment. Any non-GSM char
 * (emoji, smart quotes) forces UCS-2: 70 then 67. Templates are written in
 * plain ASCII to stay GSM.
 */

const GSM_BASIC = new Set(
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑܧ¿abcdefghijklmnopqrstuvwxyzäöñüà",
);
const GSM_EXTENDED = new Set("^{}\\[~]|€");

export function countSegments(text: string): number {
  let septets = 0;
  let gsm = true;
  for (const ch of text) {
    if (GSM_BASIC.has(ch)) septets += 1;
    else if (GSM_EXTENDED.has(ch)) septets += 2;
    else {
      gsm = false;
      break;
    }
  }
  if (gsm) {
    if (septets === 0) return 1;
    return septets <= 160 ? 1 : Math.ceil(septets / 153);
  }
  // UCS-2 counts UTF-16 code units (surrogate pairs = 2).
  const units = text.length;
  return units <= 70 ? 1 : Math.ceil(units / 67);
}

export class MessageTooLongError extends Error {
  constructor(text: string, reason: string) {
    super(`refusing to send (${reason}): ${text.slice(0, 80)}…`);
    this.name = "MessageTooLongError";
  }
}

/** The pre-send gate: hard char ceiling from config AND never more than 2 segments. */
export function enforceSendable(
  text: string,
  messaging: { charTarget: number; hardCeilingChars: number },
): { segments: number } {
  if (text.length > messaging.hardCeilingChars) {
    throw new MessageTooLongError(
      text,
      `${text.length} chars > ${messaging.hardCeilingChars} ceiling`,
    );
  }
  const segments = countSegments(text);
  if (segments > 2) {
    throw new MessageTooLongError(text, `${segments} segments > 2`);
  }
  return { segments };
}
