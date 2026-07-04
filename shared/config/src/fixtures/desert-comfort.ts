import type { ClientConfig } from "../schema.js";

/**
 * Universal Test Profile — "Desert Comfort HVAC" (fictional), persona doc §5.
 * Every test, prompt iteration, and canary run uses this profile before any
 * real client data is plugged in. This is the ideal template real clients are
 * tailored from (D6).
 */
export const desertComfort: ClientConfig = {
  companyName: "Desert Comfort HVAC",
  agentName: "AVA",
  timezone: "America/Phoenix",
  businessHours: {
    mon: { open: "07:00", close: "18:00" },
    tue: { open: "07:00", close: "18:00" },
    wed: { open: "07:00", close: "18:00" },
    thu: { open: "07:00", close: "18:00" },
    fri: { open: "07:00", close: "18:00" },
    sat: { open: "08:00", close: "14:00" },
    sun: null,
  },
  afterHoursPolicy: "emergency_dispatch",
  serviceArea: "Phoenix, Scottsdale, Tempe, Mesa, Chandler — 25 mile radius",
  services: [
    "AC repair",
    "AC installation/replacement",
    "furnace repair",
    "furnace installation",
    "heat pump service",
    "mini-split install/service",
    "duct cleaning",
    "seasonal maintenance plans",
    "smart thermostat installation",
    "indoor air quality systems",
  ],
  servicesNotOffered: ["plumbing", "electrical (non-HVAC)", "appliance repair", "general handyman"],
  fees: {
    serviceCallFee: "$89 service call fee, waived if the repair is completed same visit",
    afterHoursFee: "additional $150 for emergency/after-hours calls",
    discloseOnAsk: true,
  },
  disclosureLine:
    "This call may be recorded, and you're speaking with an automated assistant.",
  calendars: [
    { techLabel: "Tech 1", calendarId: "PLACEHOLDER_TECH1_CALENDAR_ID" },
    { techLabel: "Tech 2", calendarId: "PLACEHOLDER_TECH2_CALENDAR_ID" },
  ],
  appointmentWindowMinutes: 60,
  escalationChain: [
    { label: "on-call tech", phone: "+16025550111", timeoutMinutes: 5 },
    { label: "owner", phone: "+16025550112", timeoutMinutes: 5 },
  ],
  bookingAuthority: "auto_book_on_exhaustion",
  ownerNumbers: ["+16025550112"],
  nudge: { waitMinutes: 120 },
  messaging: { charTarget: 160, hardCeilingChars: 300 },
  seasonal: {
    extremeHeatF: 95,
    extremeColdF: 45,
    noCoolP1Months: [5, 6, 7, 8, 9],
    noHeatP1Months: [11, 12, 1, 2],
    latitude: 33.4484,
    longitude: -112.074,
  },
  caps: {
    softDailyLlmCalls: 200,
    hardDailyLlmCalls: 500,
    softDailySmsSegments: 300,
    hardDailySmsSegments: 800,
  },
  brandVoice: {
    toneDescriptors: ["straightforward", "no-nonsense", "we tell it to you straight"],
    echoPhrases: [],
    neverSay: ["upsell pressure", "limited-time offer"],
  },
};
