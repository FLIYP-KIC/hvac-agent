-- Canary client seed (OBSERVABILITY layer 3). Run once after init.sql:
--   psql "$NEON_DATABASE_URL_OPS" -f ops-db/sql/seed-canary.sql
-- Uses the Desert Comfort test profile with placeholder calendar ids and the
-- Twilio magic test caller. Replace twilio_number with your real toll-free
-- test number (MANUAL_SETUP A2) before the first canary run.
INSERT INTO clients (company_name, twilio_number, status, timezone, config)
VALUES (
  'Desert Comfort HVAC (CANARY)',
  '+15005550199',
  'canary',
  'America/Phoenix',
  '{
    "companyName": "Desert Comfort HVAC",
    "agentName": "AVA",
    "timezone": "America/Phoenix",
    "businessHours": {
      "mon": {"open": "07:00", "close": "18:00"},
      "tue": {"open": "07:00", "close": "18:00"},
      "wed": {"open": "07:00", "close": "18:00"},
      "thu": {"open": "07:00", "close": "18:00"},
      "fri": {"open": "07:00", "close": "18:00"},
      "sat": {"open": "08:00", "close": "14:00"},
      "sun": null
    },
    "afterHoursPolicy": "emergency_dispatch",
    "serviceArea": "Phoenix, Scottsdale, Tempe, Mesa, Chandler - 25 mile radius",
    "services": ["AC repair", "AC installation/replacement", "furnace repair", "heat pump service", "seasonal maintenance plans"],
    "servicesNotOffered": ["plumbing", "electrical (non-HVAC)"],
    "fees": {"serviceCallFee": "$89 service call fee, waived if the repair is completed same visit", "discloseOnAsk": true},
    "calendars": [{"techLabel": "Canary Tech", "calendarId": "PLACEHOLDER_CANARY_CALENDAR_ID"}],
    "appointmentWindowMinutes": 60,
    "escalationChain": [{"label": "canary sink", "phone": "+15005550006", "timeoutMinutes": 5}],
    "bookingAuthority": "auto_book_on_exhaustion",
    "ownerNumbers": ["+15005550006"],
    "nudge": {"waitMinutes": 120},
    "messaging": {"charTarget": 160, "hardCeilingChars": 300},
    "seasonal": {"extremeHeatF": 95, "extremeColdF": 45, "noCoolP1Months": [5,6,7,8,9], "noHeatP1Months": [11,12,1,2], "latitude": 33.4484, "longitude": -112.074},
    "caps": {"softDailyLlmCalls": 50, "hardDailyLlmCalls": 100, "softDailySmsSegments": 50, "hardDailySmsSegments": 100}
  }'::jsonb
)
ON CONFLICT (twilio_number) DO NOTHING;
