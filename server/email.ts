// Transactional email sending for the app (password reset, etc.).
//
// Uses the Resend integration. Until Resend is connected, the client loader
// resolves to null and callers degrade gracefully (no email is sent, but the
// flow does not error out and does not leak which addresses exist).

type ResendFactory = () => Promise<any>;

let factoryLoaded = false;
let resendClientFactory: ResendFactory | null = null;

async function loadFactory(): Promise<ResendFactory | null> {
  if (factoryLoaded) return resendClientFactory;
  factoryLoaded = true;
  try {
    // server/resendClient.ts is created when the Resend connection is added.
    const mod: any = await import("./resendClient");
    resendClientFactory = mod.getUncachableResendClient ?? null;
  } catch {
    resendClientFactory = null;
  }
  return resendClientFactory;
}

const FROM_ADDRESS = process.env.RESEND_FROM_EMAIL || "Equity Decision Desk <onboarding@resend.dev>";

export async function isEmailConfigured(): Promise<boolean> {
  return (await loadFactory()) !== null;
}

export async function sendPasswordResetEmail(
  to: string,
  resetUrl: string,
): Promise<boolean> {
  const factory = await loadFactory();
  if (!factory) {
    console.warn("[email] Resend not configured; skipping password reset email to", to);
    return false;
  }
  try {
    const resend = await factory();
    await resend.emails.send({
      from: FROM_ADDRESS,
      to: [to],
      subject: "Reset your Equity Decision Desk password",
      html: `
        <div style="font-family: -apple-system, Segoe UI, Roboto, sans-serif; max-width: 480px; margin: 0 auto; color: #0f172a;">
          <h2 style="margin: 0 0 12px;">Reset your password</h2>
          <p style="margin: 0 0 16px; line-height: 1.5;">
            We received a request to reset the password for your Equity Decision Desk account.
            Click the button below to choose a new password. This link expires in 1 hour.
          </p>
          <p style="margin: 0 0 24px;">
            <a href="${resetUrl}" style="background: #0f172a; color: #fff; padding: 10px 18px; border-radius: 6px; text-decoration: none; display: inline-block;">
              Set a new password
            </a>
          </p>
          <p style="margin: 0 0 8px; font-size: 13px; color: #64748b;">
            If the button doesn't work, copy and paste this link into your browser:
          </p>
          <p style="margin: 0 0 24px; font-size: 13px; word-break: break-all;">
            <a href="${resetUrl}">${resetUrl}</a>
          </p>
          <p style="margin: 0; font-size: 13px; color: #64748b;">
            If you didn't request this, you can safely ignore this email — your password won't change.
          </p>
        </div>
      `,
    });
    return true;
  } catch (err) {
    console.error("[email] Failed to send password reset email:", err);
    return false;
  }
}
