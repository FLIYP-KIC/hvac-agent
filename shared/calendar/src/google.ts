import { JWT } from "google-auth-library";
import type { CalendarProvider, Interval } from "./index.js";

/**
 * Google Calendar implementation of CalendarProvider — REST via authorized
 * fetch, service-account auth (D18: clients share their calendars with the SA).
 * Network code stays thin here; all slot logic lives in index.ts where it's
 * unit-tested. Exercised for real by the live-call test gate (MANUAL_SETUP D6),
 * plus the fallback suite covers its failure behavior.
 */
const CAL = "https://www.googleapis.com/calendar/v3";

export function googleCalendarProvider(
  credentialsJson: string | undefined = process.env.GOOGLE_CALENDAR_CREDENTIALS,
): CalendarProvider {
  let client: JWT | undefined;

  function jwt(): JWT {
    if (!client) {
      if (!credentialsJson) {
        throw new Error(
          "GOOGLE_CALENDAR_CREDENTIALS is not set — see MANUAL_SETUP.md A12/A13",
        );
      }
      const creds = JSON.parse(credentialsJson);
      client = new JWT({
        email: creds.client_email,
        key: creds.private_key,
        scopes: ["https://www.googleapis.com/auth/calendar"],
      });
    }
    return client;
  }

  async function freeBusy(
    calendarIds: string[],
    from: Date,
    to: Date,
  ): Promise<Map<string, Interval[]>> {
    const res = await jwt().request<{
      calendars: Record<string, { busy?: Array<{ start: string; end: string }> }>;
    }>({
      url: `${CAL}/freeBusy`,
      method: "POST",
      data: {
        timeMin: from.toISOString(),
        timeMax: to.toISOString(),
        items: calendarIds.map((id) => ({ id })),
      },
    });
    const map = new Map<string, Interval[]>();
    for (const id of calendarIds) {
      const busy = res.data.calendars?.[id]?.busy ?? [];
      map.set(
        id,
        busy.map((b) => ({ start: new Date(b.start), end: new Date(b.end) })),
      );
    }
    return map;
  }

  return {
    getBusy: freeBusy,

    async isSlotFree(calendarId, start, end) {
      const busy = await freeBusy([calendarId], start, end);
      const intervals = busy.get(calendarId) ?? [];
      return !intervals.some((b) => b.start < end && b.end > start);
    },

    async createEvent(calendarId, event) {
      const res = await jwt().request<{ id: string }>({
        url: `${CAL}/calendars/${encodeURIComponent(calendarId)}/events`,
        method: "POST",
        data: {
          summary: event.summary,
          description: event.description,
          start: { dateTime: event.start.toISOString() },
          end: { dateTime: event.end.toISOString() },
        },
      });
      return res.data.id;
    },
  };
}
