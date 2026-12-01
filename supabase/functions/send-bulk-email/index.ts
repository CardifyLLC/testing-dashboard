import { sendResendMessage } from '../_shared/resend-mailer.mjs';
/**
 * send-bulk-email — sends an email to a list of recipients
 * Uses the same Resend service account as reject-order
 *
 * POST body: { emails: string[], subject: string, body: string }
 */

import { adminAuthError, requireAdmin } from '../_shared/requireAdmin.ts';

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });





async function sendEmail(apiKey: string, senderEmail: string, toEmail: string, subject: string, body: string, isHtml: boolean, unsubscribeUrl: string) {
  const finalBody = appendUnsubscribeFooter(body, unsubscribeUrl, isHtml);
  return sendResendMessage({ apiKey, senderEmail, to: toEmail, subject: subject.replace(/[\r\n]+/g, ' '),
    ...(isHtml ? { html: finalBody } : { text: finalBody }),
    headers: { 'List-Unsubscribe': '<' + unsubscribeUrl + '>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } });
}

Deno.serve(async (req) => {
  try {
    await requireAdmin(req);
  } catch (error) {
    return adminAuthError(error) || Response.json({ error: 'Admin authentication failed.' }, { status: 500 });
  }
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed." });

  const resendApiKey = Deno.env.get("RESEND_API_KEY");
  const senderEmail = Deno.env.get("RESEND_FROM_EMAIL") ?? "professor@tcgplaytest.com";


  if (!resendApiKey) return json(500, { error: "Missing RESEND_API_KEY secret." });

  let body: { emails?: unknown; subject?: unknown; body?: unknown };
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Invalid JSON body." });
  }

  const emails = Array.isArray(body.emails) ? body.emails.filter((e): e is string => typeof e === "string" && e.includes("@")) : [];
  const subject = typeof body.subject === "string" ? body.subject.trim() : "";
  const emailBody = typeof body.body === "string" ? body.body.trim() : "";

  if (!emails.length) return json(400, { error: "No valid emails provided." });
  if (!subject) return json(400, { error: "Subject is required." });
  if (!emailBody) return json(400, { error: "Body is required." });

  const apiKey = resendApiKey;

  let sent = 0;
  let failed = 0;

  for (const email of emails) {
    try {
      await sendEmail(apiKey, senderEmail, email, subject, emailBody);
      sent++;
    } catch {
      failed++;
    }
  }

  return json(200, { success: true, sent, failed, total: emails.length });
});
