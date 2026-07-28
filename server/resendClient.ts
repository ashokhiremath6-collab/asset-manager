// Resend email client via Replit Connectors SDK.
// The SDK handles identity, token refresh, and auth headers automatically.
// Do NOT cache the returned client — tokens expire; call getUncachableResendClient() fresh each time.

import { ReplitConnectors } from "@replit/connectors-sdk";

interface SendEmailParams {
  from: string;
  to: string[];
  subject: string;
  html: string;
}

interface ResendClient {
  emails: {
    send(params: SendEmailParams): Promise<{ id: string }>;
  };
}

export async function getUncachableResendClient(): Promise<ResendClient> {
  const connectors = new ReplitConnectors();

  return {
    emails: {
      async send(params: SendEmailParams) {
        const response = await connectors.proxy("resend", "/emails", {
          method: "POST",
          body: JSON.stringify(params),
          headers: { "Content-Type": "application/json" },
        });
        if (!response.ok) {
          const errText = await response.text().catch(() => String(response.status));
          throw new Error(`Resend API error ${response.status}: ${errText}`);
        }
        return response.json() as Promise<{ id: string }>;
      },
    },
  };
}
