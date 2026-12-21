import "@testing-library/jest-dom";

// Importing @prisma/client loads the developer's .env, which never overrides a
// variable that is already set. Pin the telephony provider to its default so a
// local `TELEPHONY_PROVIDER="none"` (SMS off while developing) can't make the
// outreach suites fail; tests that need another provider set it themselves.
process.env.TELEPHONY_PROVIDER = "twilio";
