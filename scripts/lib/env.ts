import { config } from "dotenv";

// CLI scripts run outside Next.js, so load the same env files it uses.
config({ path: ".env.local", quiet: true });
config({ quiet: true });
