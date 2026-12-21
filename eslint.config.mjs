import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // AgentCore direct-code deployment bundle (npm run agentcore:build).
    "dist/**",
  ]),
  // C-WA-9 (docs/compliance.md): every outbound message goes through the Outbound Guard.
  // Only outbound-guard.ts may create a channel sender (WhatsApp, Telegram); everything else sends through the guard.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/lib/channels/outbound-guard.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: ["**/whatsapp/sender", "./sender", "@/lib/channels/whatsapp/sender"],
          importNames: ["createWhatsAppSender"],
          message: "C-WA-9: gửi tin qua Outbound Guard (src/lib/channels/outbound-guard.ts), không gọi sender trực tiếp.",
        }, {
          group: ["**/telegram/sender", "./sender", "@/lib/channels/telegram/sender"],
          importNames: ["createTelegramSender"],
          message: "C-WA-9: gửi tin qua Outbound Guard (src/lib/channels/outbound-guard.ts), không gọi sender trực tiếp.",
        }],
      }],
    },
  },
]);

export default eslintConfig;
