/**
 * Owner SMS commands (D17). Deterministic regex only — a model never parses
 * these, so command handling is injection-inert by construction. Anything that
 * doesn't match exactly falls through to the normal caller flow (owners are
 * allowed to be customers too).
 */
export type OwnerCommand =
  | { type: "pause_today" }
  | { type: "resume" }
  | { type: "closed"; date: string }
  | { type: "status" };

export function parseOwnerCommand(body: string): OwnerCommand | null {
  const text = body.trim();
  if (/^pause\s+today$/i.test(text)) return { type: "pause_today" };
  if (/^resume$/i.test(text)) return { type: "resume" };
  if (/^status$/i.test(text)) return { type: "status" };
  const closed = text.match(/^closed\s+(\d{4}-\d{2}-\d{2})$/i);
  if (closed) return { type: "closed", date: closed[1]! };
  return null;
}
