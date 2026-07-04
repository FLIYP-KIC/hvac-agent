import { z } from "zod";

/**
 * The clients-row contract (S3). One validated config object per paying client —
 * the entire onboarding footprint. Nothing client-specific exists anywhere else.
 * Mirrors the persona doc §6 customization template; rulings in docs/DECISIONS.md.
 *
 * .strip() everywhere: unknown fields never travel downstream (SECURITY.md §1.3).
 */

const E164 = z
  .string()
  .regex(/^\+[1-9]\d{6,14}$/, "phone numbers must be E.164 (+16025550100)");

/** "HH:MM" 24h local time. */
const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "expected HH:MM");

const DayHours = z
  .object({ open: HHMM, close: HHMM })
  .nullable(); // null = closed that day

export const BusinessHoursSchema = z.object({
  mon: DayHours,
  tue: DayHours,
  wed: DayHours,
  thu: DayHours,
  fri: DayHours,
  sat: DayHours,
  sun: DayHours,
});

const EscalationHop = z.object({
  label: z.string().min(1), // "on-call tech", "owner", "backup"
  phone: E164,
  timeoutMinutes: z.number().int().min(1).max(60).default(5),
});

const MONTHS = z.number().int().min(1).max(12);

export const ClientConfigSchema = z
  .object({
    companyName: z.string().min(1),
    /** Agent name spoken on calls/texts — "AVA" renamed per client (persona §2.1). */
    agentName: z.string().min(1).default("AVA"),
    timezone: z.string().min(1).default("America/Phoenix"), // IANA (D15)
    businessHours: BusinessHoursSchema,
    afterHoursPolicy: z.enum(["emergency_dispatch", "answering_only", "none"]),
    serviceArea: z.string().min(1),
    services: z.array(z.string().min(1)).min(1),
    servicesNotOffered: z.array(z.string()).default([]),

    /** Pricing the agent may disclose — only if asked, only these strings (SECURITY §1.5). */
    fees: z
      .object({
        serviceCallFee: z.string().optional(), // e.g. "$89, waived if repair completed same visit"
        afterHoursFee: z.string().optional(),
        maintenancePlan: z.string().optional(),
        discloseOnAsk: z.boolean().default(true),
      })
      .default({ discloseOnAsk: true }),

    /** Recording + AI disclosure appended to the greeting (D10). */
    disclosureLine: z
      .string()
      .default("This call may be recorded, and you're speaking with an automated assistant."),

    /** One Google Calendar per tech; availability = union (D16). */
    calendars: z
      .array(z.object({ techLabel: z.string().min(1), calendarId: z.string().min(1) }))
      .min(1),
    appointmentWindowMinutes: z.number().int().min(30).max(240).default(60),

    /** P1 chain, walked hop by hop with per-hop timeout (D8). */
    escalationChain: z.array(EscalationHop).min(1),
    bookingAuthority: z.enum(["auto_book_on_exhaustion", "approval_required"]),

    /** Numbers whose texts are treated as owner COMMANDS, never as callers (D17). */
    ownerNumbers: z.array(E164).min(1),

    nudge: z
      .object({ waitMinutes: z.number().int().min(15).max(1440).default(120) })
      .default({ waitMinutes: 120 }),

    /** Message-length discipline — hard ceiling is structural, max 300 (2 segments). */
    messaging: z
      .object({
        charTarget: z.number().int().min(60).max(160).default(160),
        hardCeilingChars: z.number().int().min(160).max(300).default(300),
      })
      .default({ charTarget: 160, hardCeilingChars: 300 }),

    /** Weather-aware seasonal P1 rules + date-band fallback (D5). */
    seasonal: z
      .object({
        extremeHeatF: z.number().default(95),
        extremeColdF: z.number().default(45),
        noCoolP1Months: z.array(MONTHS).default([5, 6, 7, 8, 9]),
        noHeatP1Months: z.array(MONTHS).default([11, 12, 1, 2]),
        latitude: z.number(),
        longitude: z.number(),
      })
      .strip(),

    /** Usage caps (D11): soft = alert, hard = degrade-not-dark. */
    caps: z
      .object({
        softDailyLlmCalls: z.number().int().min(1).default(200),
        hardDailyLlmCalls: z.number().int().min(1).default(500),
        softDailySmsSegments: z.number().int().min(1).default(300),
        hardDailySmsSegments: z.number().int().min(1).default(800),
      })
      .default({})
      .refine(
        (c) =>
          c.hardDailyLlmCalls >= c.softDailyLlmCalls &&
          c.hardDailySmsSegments >= c.softDailySmsSegments,
        { message: "hard caps must be >= soft caps" },
      ),

    brandVoice: z
      .object({
        toneDescriptors: z.array(z.string()).default([]),
        echoPhrases: z.array(z.string()).default([]),
        neverSay: z.array(z.string()).default([]),
      })
      .default({}),
  })
  .strip();

export type ClientConfig = z.infer<typeof ClientConfigSchema>;
export type BusinessHours = z.infer<typeof BusinessHoursSchema>;

/** Parse + validate a clients.config jsonb value. Throws with field paths on failure. */
export function parseClientConfig(raw: unknown): ClientConfig {
  return ClientConfigSchema.parse(raw);
}
