/**
 * Enquiries from the public site.
 *
 * These arrive before an organisation exists, so they sit outside the tenant
 * tables entirely. The record is stored first and the notification attempted
 * afterwards: a mail failure must not lose the enquiry.
 */
import { getDb } from "../db/driver";
import { newId } from "../core/ids";
import { env } from "../core/env";
import { logger } from "../core/logger";
import { getEmailTransport } from "../notifications/channels";

export interface DemoRequestInput {
  name: string;
  email: string;
  company: string;
  countries: string | null;
  ipHash: string | null;
}

export interface DemoRequestResult {
  id: string;
  notified: boolean;
  /** Where the enquiry was routed, so the confirmation can be specific. */
  destination: string;
}

export async function recordDemoRequest(input: DemoRequestInput): Promise<DemoRequestResult> {
  const id = newId("aud");
  await getDb().run(
    `INSERT INTO demo_requests (id, name, email, company, countries, status, ip_hash, created_at)
     VALUES (?, ?, ?, ?, ?, 'received', ?, ?)`,
    [
      id,
      input.name,
      input.email.trim().toLowerCase(),
      input.company,
      input.countries,
      input.ipHash,
      new Date().toISOString(),
    ],
  );

  const transport = getEmailTransport();
  let notified = false;
  try {
    await transport.send({
      to: env.emailFrom,
      subject: `Demo request — ${input.company}`,
      text: [
        `${input.name} (${input.email}) at ${input.company} asked for a walkthrough.`,
        input.countries ? `Countries they employ in: ${input.countries}` : "No countries given.",
        `Reference: ${id}`,
      ].join("\n"),
    });
    notified = true;
    await getDb().run("UPDATE demo_requests SET notified = 1 WHERE id = ?", [id]);
  } catch (error) {
    logger.warn("enquiries.notification_failed", { transport: transport.name });
    void error;
  }

  return { id, notified, destination: env.emailFrom };
}
