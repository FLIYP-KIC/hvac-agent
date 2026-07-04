import { serve } from "@hono/node-server";
import { tasks } from "@trigger.dev/sdk/v3";
import { opsPool } from "@hvac/ops-db";
import { getAvailableSlots, googleCalendarProvider, localParts } from "@hvac/shared-calendar";
import { parseClientConfig } from "@hvac/shared-config";
import { createGateway } from "./app.js";

/**
 * Production wiring only — no logic here (all logic is in app.ts + shared
 * packages, which is what the tests cover). Deploy anywhere Node runs; set
 * GATEWAY_BASE_URL to the public URL Twilio/Retell webhooks point at (A14).
 */

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set — see MANUAL_SETUP.md`);
  return v;
}

const db = opsPool();
const provider = googleCalendarProvider();

const app = createGateway({
  publicBaseUrl: requireEnv("GATEWAY_BASE_URL"),
  twilioAuthToken: requireEnv("TWILIO_AUTH_TOKEN"),
  retellWebhookSecret: requireEnv("RETELL_WEBHOOK_SECRET"),
  calendarFnSecret: requireEnv("CALENDAR_FN_SHARED_SECRET"),

  trigger: async (task, payload) => {
    await tasks.trigger(task, payload);
  },

  logOpsEvent: async (severity, kind, detail) => {
    await db.query(
      `INSERT INTO ops_events (severity, kind, detail) VALUES ($1, $2, $3)`,
      [severity, kind, JSON.stringify(detail ?? {})],
    );
  },

  checkAvailability: async (toNumber) => {
    const res = await db.query(
      `SELECT id, config, paused_until FROM clients WHERE twilio_number = $1 AND status IN ('active','canary')`,
      [toNumber],
    );
    const row = res.rows[0];
    if (!row) return { clientFound: false, slots: [] };
    if (row.paused_until && new Date(row.paused_until) > new Date()) {
      return { clientFound: true, slots: [] }; // owner paused booking (D17)
    }
    const config = parseClientConfig(row.config);
    const closures = await db.query(
      `SELECT closed_on::text FROM client_closures WHERE client_id = $1`,
      [row.id],
    );
    const slots = await getAvailableSlots(provider, config, {
      closures: closures.rows.map((r: { closed_on: string }) => r.closed_on),
    });
    return {
      clientFound: true,
      slots: slots.map((s) => ({
        start: s.start.toISOString(),
        end: s.end.toISOString(),
        techCalendarId: s.techCalendarId,
        label: spokenLabel(s.start, s.end, config.timezone),
      })),
    };
  },
});

/** "Monday 7 to 8 AM" — what AVA reads to the caller. */
function spokenLabel(start: Date, end: Date, tz: string): string {
  const day = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long" }).format(start);
  const s = localParts(tz, start);
  const e = localParts(tz, end);
  const fmt = (h: number) => `${((h + 11) % 12) + 1} ${h < 12 ? "AM" : "PM"}`;
  return `${day} ${fmt(s.hour)} to ${fmt(e.hour)}`;
}

const port = Number(process.env.PORT ?? 8080);
serve({ fetch: app.fetch, port });
// eslint-disable-next-line no-console
console.info(`gateway listening on :${port}`);
