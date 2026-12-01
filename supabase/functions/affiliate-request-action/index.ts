import { sendResendMessage as sendNotificationMessage } from '../_shared/resend-mailer.mjs';
import { adminAuthError, requireAdmin } from '../_shared/requireAdmin.ts';

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const hasServiceRole = (authorization: string | null, serviceRoleKey: string) => {
  // The verified dashboard-admin gate above is authoritative.
  if (authorization?.startsWith('Bearer ')) return true;
  if (authorization === `Bearer ${serviceRoleKey}`) return true;
  const token = authorization?.replace(/^Bearer\s+/i, "") ?? "";
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  try {
    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const payload = JSON.parse(atob(padded));
    return payload?.role === "service_role";
  } catch {
    return false;
  }
};







Deno.serve(async (request) => {
  try {
    await requireAdmin(request);
  } catch (error) {
    return adminAuthError(error) || Response.json({ error: 'Admin authentication failed.' }, { status: 500 });
  }
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json(405, { error: "Method not allowed." });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const resendApiKey = Deno.env.get("RESEND_API_KEY");
  const senderEmail = Deno.env.get("RESEND_FROM_EMAIL") ?? "professor@tcgplaytest.com";

  const affiliateStoreUrl = Deno.env.get("AFFILIATE_STORE_URL") ?? "https://www.tcgplaytest.com";
  if (!supabaseUrl || !serviceRoleKey || !resendApiKey) {
    return json(500, { error: "The affiliate review email service is not configured." });
  }
  if (!hasServiceRole(request.headers.get("Authorization"), serviceRoleKey)) {
    return json(401, { error: "Unauthorized." });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: "Invalid request body." });
  }

  const requestId = typeof body.requestId === "string" ? body.requestId.trim() : "";
  const action = body.action === "approved" || body.action === "rejected" ? body.action : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!requestId || !action || !message) {
    return json(400, { error: "Request, action, and profile message are required." });
  }
  if (message.length > 2000) {
    return json(400, { error: "The profile message must be 2,000 characters or fewer." });
  }

  const headers = {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    "Content-Type": "application/json",
  };
  const loadResponse = await fetch(
    `${supabaseUrl}/rest/v1/affiliate_applications?id=eq.${encodeURIComponent(requestId)}&select=*`,
    { headers },
  );
  const rows = await loadResponse.json().catch(() => []);
  if (!loadResponse.ok) return json(500, { error: "Could not load the affiliate application." });

  const application = Array.isArray(rows) ? rows[0] : null;
  if (!application) return json(404, { error: "Affiliate application not found." });
  if (application.status !== "pending") {
    return json(409, { error: "This application has already been reviewed." });
  }
  if (typeof application.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(application.email)) {
    return json(400, { error: "This application does not have a valid email address." });
  }

  const startedAt = new Date().toISOString();
  const affiliateToken = action === "approved"
    ? crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()
    : null;
  const affiliateCode = affiliateToken;
  const affiliateLink = affiliateToken
    ? `${affiliateStoreUrl.replace(/\/+$/, "")}/r/${encodeURIComponent(affiliateToken)}`
    : null;
  const claimResponse = await fetch(
    `${supabaseUrl}/rest/v1/affiliate_applications?id=eq.${encodeURIComponent(requestId)}&status=eq.pending`,
    {
      method: "PATCH",
      headers: { ...headers, Prefer: "return=representation" },
      body: JSON.stringify({
        status: "reviewing",
        decision_email_status: "sending",
        decision_email_error: null,
        updated_at: startedAt,
      }),
    },
  );
  const claimedRows = await claimResponse.json().catch(() => []);
  if (!claimResponse.ok) return json(500, { error: "Could not begin reviewing the application." });
  if (!Array.isArray(claimedRows) || !claimedRows[0]) {
    return json(409, { error: "This application is already being reviewed. Refresh the page." });
  }

  const subject = action === "approved"
    ? "Welcome to the TCGPlaytest Affiliate Program"
    : "Your TCGPlaytest Affiliate Program application";
  const emailText = [
    `Hi ${String(application.name || "there").trim().split(/\s+/)[0]},`,
    "",
    message,
    ...(affiliateLink ? ["", "Your affiliate link:", affiliateLink] : []),
    "",
    "Best,",
    "The TCGPlaytest Team",
  ].join("\n");

  let gmailMessageId: string;
  try {
    const apiKey = resendApiKey;
    gmailMessageId = await sendNotificationMessage({
      apiKey,
      senderEmail,
      to: application.email,
      subject,
      text: emailText,
    });
  } catch (error) {
    const errorMessage = "The notification email could not be sent. Check the Resend API key and verified sender configuration.";
    await fetch(
      `${supabaseUrl}/rest/v1/affiliate_applications?id=eq.${encodeURIComponent(requestId)}&status=eq.reviewing`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({
          status: "pending",
          decision_email_status: "failed",
          decision_email_error: errorMessage.slice(0, 1000),
          updated_at: new Date().toISOString(),
        }),
      },
    );
    return json(500, { error: errorMessage });
  }

  const reviewedAt = new Date().toISOString();
  const updateResponse = await fetch(
    `${supabaseUrl}/rest/v1/affiliate_applications?id=eq.${encodeURIComponent(requestId)}&status=eq.reviewing`,
    {
      method: "PATCH",
      headers: { ...headers, Prefer: "return=representation" },
      body: JSON.stringify({
        status: action === "rejected" ? "declined" : "approved",
        decision_message: message,
        decision_email_status: "sent",
        decision_email_sent_at: reviewedAt,
        decision_email_message_id: gmailMessageId,
        decision_email_error: null,
        reviewed_at: reviewedAt,
        updated_at: reviewedAt,
        ...(affiliateCode ? { affiliate_code: affiliateCode, affiliate_link: affiliateLink } : {}),
      }),
    },
  );
  const updatedRows = await updateResponse.json().catch(() => []);
  if (!updateResponse.ok || !Array.isArray(updatedRows) || !updatedRows[0]) {
    return json(500, {
      error: "The email was sent, but the application status could not be finalized. Refresh before trying again.",
    });
  }

  return json(200, { success: true, request: updatedRows[0] });
});
