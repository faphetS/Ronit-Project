import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    // The lead sources also write the CRM now (leads-intake/lead-intake.beside.ts), so no test may reach a real CRM
    // database: a DATABASE_URL from the shell or a local .env is ignored (dotenv never overrides a variable already set).
    env: { DATABASE_URL: "" },
    include: ["src/**/*.test.ts", "sandbox/**/*.test.ts"],
    // Main's test files run without the CRM writes beside Monday; a *.crm.test.ts file opts back in (src/test-setup.ts).
    setupFiles: ["src/test-setup.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/types/**"],
    },
  },
});
