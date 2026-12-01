// Shared by Node server routes and Supabase Edge Functions. Never return provider
// response bodies: they may contain addresses, message content, or credentials.
const emailAddress = value => typeof value === 'string' && value.length <= 254
  && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$/.test(value);

function resendConfig(env) {
  const apiKey = env('RESEND_API_KEY');
  const senderEmail = env('RESEND_FROM_EMAIL') || 'professor@tcgplaytest.com';
  if (typeof apiKey !== 'string' || !apiKey.startsWith('re_') || /\s/.test(apiKey) || !emailAddress(senderEmail)) {
    throw Object.assign(new Error('MAIL_CONFIG'), { definitelyRejected: true, retrySafe: true });
  }
  return { apiKey, senderEmail };
}

async function sendResendMessage(options, fetchImpl = fetch) {
  const { apiKey, senderEmail, to, subject, text, html, replyTo, headers, idempotencyKey, senderName = 'TCGPlaytest' } = options;
  if (!apiKey?.startsWith('re_') || /\s/.test(apiKey) || !emailAddress(senderEmail)
      || !emailAddress(to) || typeof subject !== 'string' || /[\r\n]/.test(subject)
      || typeof senderName !== 'string' || /[\r\n<>]/.test(senderName)
      || (typeof text !== 'string' && typeof html !== 'string')
      || (text !== undefined && typeof text !== 'string') || (html !== undefined && typeof html !== 'string')
      || (replyTo !== undefined && !emailAddress(replyTo))
      || (idempotencyKey !== undefined && (typeof idempotencyKey !== 'string' || !/^[\x21-\x7e]{1,256}$/.test(idempotencyKey)))) {
    throw Object.assign(new Error('Invalid email configuration or message'), { definitelyRejected: true, retrySafe: true });
  }
  // No automatic retry after an unknown outcome. Existing business-event claims
  // remain authoritative after Resend's 24-hour idempotency window expires.
  let response;
  try {
    response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey || `tcgp-${crypto.randomUUID()}` },
      body: JSON.stringify({ from: `${senderName} <${senderEmail}>`, to: [to], subject,
        ...(text === undefined ? {} : { text }), ...(html === undefined ? {} : { html }),
        ...(replyTo ? { reply_to: replyTo } : {}), ...(headers ? { headers } : {}) }),
    });
  } catch {
    throw Object.assign(new Error('Email delivery is unconfirmed. Check Resend before resending.'), { definitelyRejected: false, retrySafe: false });
  }
  if (!response.ok) {
    // 409 (concurrent idempotent request), 408 and 5xx can have unknown outcomes.
    const rejected = [400, 401, 403, 404, 413, 422, 429].includes(response.status);
    throw Object.assign(new Error(`Resend returned HTTP ${response.status}. Message delivery was not confirmed.`),
      { definitelyRejected: rejected, retrySafe: rejected, status: response.status });
  }
  const receipt = await response.json().catch(() => null);
  if (typeof receipt?.id !== 'string' || !receipt.id) {
    throw Object.assign(new Error('Email delivery is unconfirmed: missing Resend receipt.'), { definitelyRejected: false, retrySafe: false });
  }
  return receipt.id;
}

// @ts-nocheck
// Generated JavaScript bundle for the Supabase index.ts editor.
// Includes requireAdmin and all tracking helpers; no local imports are required.
// Source: professor-dashboard-main/supabase/functions/shipment-tracking/index.ts
// Regenerate with: node tools/bundle-shipment-tracking.cjs

// professor-dashboard-main/supabase/functions/_shared/requireAdmin.ts
async function requireAdmin(request) {
  if (request.method === "OPTIONS") return { id: "preflight", email: "" };
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!supabaseUrl || !serviceRoleKey) throw new Error("ADMIN_CONFIG_MISSING");
  if (!token || token === serviceRoleKey) throw new Error("UNAUTHORIZED");
  const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, { headers: { apikey: serviceRoleKey, Authorization: `Bearer ${token}` } });
  if (!userResponse.ok) throw new Error("UNAUTHORIZED");
  const user = await userResponse.json();
  if (!user?.id || !user?.email) throw new Error("UNAUTHORIZED");
  const response = await fetch(`${supabaseUrl}/rest/v1/dashboard_admins?user_id=eq.${encodeURIComponent(user.id)}&enabled=eq.true&select=user_id&limit=1`, { headers: { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` } });
  const admins = response.ok ? await response.json() : [];
  if (!admins?.length) throw new Error("FORBIDDEN");
  return { id: user.id, email: user.email };
}

// professor-dashboard-main/supabase/functions/_shared/shipment-tracking.mjs
var MAX_CSV_BYTES = 2 * 1024 * 1024;
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function identifier(value) {
  const text = typeof value === "string" ? value.trim() : "";
  const match = /^="([a-zA-Z0-9_-]+)"$/.exec(text);
  return match ? match[1] : text;
}
function referenceType(value) {
  if (UUID.test(value)) return "id";
  if (/^cs_(?:test_|live_)?[A-Za-z0-9_]{8,180}$/.test(value)) return "stripe_session_id";
  if (/^temp_[A-Za-z0-9_-]{8,180}$/.test(value)) return "metadata->>tempOrderId";
  return null;
}
function normalizeCarrier(value) {
  const text = String(value || "").trim();
  if (/\bAsendia\b|Simple Export Rate/i.test(text)) return "Asendia";
  if (/\bUSPS\b|United States Postal/i.test(text)) return "USPS";
  if (/\bUPS\b|United Parcel/i.test(text)) return "UPS";
  if (/\bFedEx\b|Federal Express/i.test(text)) return "FedEx";
  if (/\bDHL\b/i.test(text)) return "DHL";
  return "";
}
function detectCarrier(tracking) {
  if (/^AHOY[A-Z0-9]+$/.test(tracking)) return "Asendia";
  if (/^1Z[A-Z0-9]{16}$/.test(tracking)) return "UPS";
  if (/^9[2345]\d{20}$/.test(tracking) || /^[A-Z]{2}\d{9}US$/.test(tracking)) return "USPS";
  return "";
}
function validEmail(value) {
  return typeof value === "string" && value.length <= 254 && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$/.test(value);
}
function normalizeShipment(input = {}) {
  const emailOnly = input.mode === "email";
  const reference = emailOnly ? "" : identifier(input.reference);
  const rawTracking = identifier(input.tracking);
  const tracking = rawTracking.replace(/[\s-]/g, "").toUpperCase();
  const carrier = normalizeCarrier(input.carrier) || detectCarrier(tracking);
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const row = { reference: UUID.test(reference) ? reference.toLowerCase() : reference, tracking, carrier, email, ...emailOnly ? { mode: "email" } : {} };
  if (emailOnly && !validEmail(email)) return { row, error: "Choose a valid customer email column." };
  if (!emailOnly && !referenceType(reference)) return { row, error: "Enter the full TCGPlaytest order ID (UUID), saved Stripe Checkout session ID, or tempOrderId. Email is not an order ID." };
  if (/^[-+]?\d+(?:\.\d+)?e[-+]?\d+$/i.test(rawTracking) || !/^[A-Z0-9]{8,40}$/.test(tracking)) return { row, error: "Invalid tracking number. Use the original CSV; spreadsheet rounding or scientific notation cannot be recovered." };
  if (tracking.startsWith("AHOY") && carrier !== "Asendia") return { row, error: "AHOY tracking conflicts with the carrier in this file. Correct or remove the Carrier / Service column." };
  if (email && !validEmail(email)) return { row, error: "The CSV email is invalid. Check the column mapping." };
  return { row, error: null };
}
function trackingUrl(carrier, tracking) {
  const id = encodeURIComponent(tracking);
  const urls = {
    USPS: `https://tools.usps.com/go/TrackConfirmAction?tLabels=${id}`,
    UPS: `https://www.ups.com/track?tracknum=${id}`,
    FedEx: `https://www.fedex.com/fedextrack/?trknbr=${id}`,
    DHL: `https://www.dhl.com/global-en/home/tracking.html?tracking-id=${id}`,
    Asendia: `https://a1.asendiausa.com/tracking/?trackingnumber=${id}`
  };
  return urls[carrier] || "";
}
function orderSnapshot(order) {
  return {
    customer_name: order.customer_name ?? null,
    customer_email: order.customer_email ?? null,
    quantity: order.quantity ?? null,
    status: order.status ?? null,
    payment_status: order.payment_status ?? null,
    shipping_address: order.shipping_address ?? null,
    uploaded_xml_filename: order.uploaded_xml_filename ?? null,
    design_name: order.design_name ?? null
  };
}
function orderProblem(order, row) {
  if (!validEmail(order.customer_email)) return "This order has no valid customer email.";
  if (!["paid", "processing", "shipped", "completed"].includes(order.status) || order.payment_status !== "paid") return "Only paid, non-cancelled orders can receive tracking emails.";
  if (row.email && row.email !== order.customer_email.toLowerCase()) return "CSV email differs from the customer email on this order. Verify the order ID.";
  return null;
}
var escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
function buildTrackingEmail(order, shipment) {
  const emailOnly = shipment.mode === "email";
  const address = order.shipping_address?.address || order.shipping_address || {};
  const destination = [address.city, address.state, address.postal_code || address.zip, address.country].filter(Boolean).join(", ");
  const date = new Date(order.created_at).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
  const details = [
    ...!emailOnly ? [["Order", order.id], ["Order date", date], ["Cards", order.quantity]] : [],
    ...order.design_name || order.uploaded_xml_filename ? [["Design", order.design_name || order.uploaded_xml_filename]] : [],
    ...destination ? [["Destination", destination]] : [],
    ...shipment.carrier ? [["Carrier", shipment.carrier]] : [],
    ["Tracking number", shipment.tracking]
  ];
  const url = trackingUrl(shipment.carrier, shipment.tracking);
  const greeting = order.customer_name ? `Hi ${order.customer_name},` : "Hi,";
  const note = "A shipping label has been created for your package. Tracking updates appear after the carrier scans your package.";
  const subject = emailOnly ? "Tracking for your TCGPlaytest shipment" : `Tracking for your TCGPlaytest order ${order.id}`;
  const trackingText = url ? `Track your package: ${url}` : "Use the tracking number above on your carrier\u2019s tracking website. If you need help finding the carrier, reply to this email.";
  const trackingHtml = url ? `<p style="margin:28px 0"><a href="${escapeHtml(url)}" style="background:#123459;color:white;padding:14px 20px;border-radius:8px;text-decoration:none">Track your package</a></p>` : `<p>${escapeHtml(trackingText)}</p>`;
  const text = `${greeting}

Your order tracking is ready.

${details.map(([label, value]) => `${label}: ${value}`).join("\n")}

${trackingText}

${note}

Questions? Reply to this email or contact support@tcgplaytest.com.

TCGPlaytest`;
  const html = `<div style="font:16px/1.6 Arial,sans-serif;color:#172033;max-width:620px;margin:auto;padding:24px"><h1 style="font-size:24px">Your order tracking is ready</h1><p>${escapeHtml(greeting)}</p><table style="width:100%;border-collapse:collapse">${details.map(([label, value]) => `<tr><th align="left" style="padding:8px;border-bottom:1px solid #ddd">${escapeHtml(label)}</th><td style="padding:8px;border-bottom:1px solid #ddd;word-break:break-word">${escapeHtml(value)}</td></tr>`).join("")}</table>${trackingHtml}<p>${note}</p><p>Questions? Reply to this email or contact <a href="mailto:support@tcgplaytest.com">support@tcgplaytest.com</a>.</p><p>TCGPlaytest</p></div>`;
  return { to: order.customer_email, subject, text, html };
}

// professor-dashboard-main/supabase/functions/_shared/shipment-tracking-handler.mjs
var cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Cache-Control": "no-store" };
var json = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
var stable = (value) => JSON.stringify(value, function(_key, item) {
  return item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]])) : item;
});
async function reviewShipments(inputs, repository) {
  const normalized = inputs.map(normalizeShipment);
  const valid = normalized.filter((item) => !item.error).map((item) => item.row);
  const emails = [...new Set(valid.filter((row) => row.mode === "email").map((row) => row.email))];
  const references = [...new Set(valid.filter((row) => row.mode !== "email").map((row) => row.reference))];
  const [orders, notifications, customers] = await Promise.all([
    references.length ? repository.lookupOrders(references) : [],
    repository.lookupNotifications([...new Set(valid.map((row) => row.tracking))]),
    emails.length ? repository.lookupCustomers(emails) : []
  ]);
  const counts = /* @__PURE__ */ new Map();
  for (const { row } of normalized) if (row.tracking) counts.set(row.tracking, (counts.get(row.tracking) || 0) + 1);
  return normalized.map(({ row, error }) => {
    const result = { row, status: "blocked", message: error, order: null };
    if (error) return result;
    if (counts.get(row.tracking) > 1) return { ...result, message: "Tracking number appears more than once in this batch. Keep one verified row." };
    if (row.mode === "email") {
      if (!customers.some((customer) => customer.email === row.email)) return { ...result, message: "No customer with this email was found. Check the email column." };
      const notification2 = notifications.find((item) => item.tracking_number === row.tracking);
      if (notification2) {
        if (notification2.recipient_email?.trim().toLowerCase() !== row.email || notification2.carrier !== row.carrier) return { ...result, message: "This tracking number is already assigned to a different customer or carrier." };
        if (notification2.status === "accepted") return { ...result, status: "accepted", message: "Already accepted by Resend. This email will not be sent again." };
        if (!["saved", "failed"].includes(notification2.status)) return { ...result, status: notification2.status, message: "Email outcome unconfirmed. Check Resend and history before resending." };
      }
      const snapshot = { customer_email: row.email };
      return {
        ...result,
        status: notification2?.status === "saved" ? "saved" : "ready",
        customer: snapshot,
        snapshot,
        message: notification2?.status === "saved" ? "Tracking saved for this email. No email sent yet." : "Customer email found. Ready for your review.",
        email: buildTrackingEmail(snapshot, row)
      };
    }
    const matches = orders.filter((order2) => [order2.id, order2.stripe_session_id, order2.temp_order_id].includes(row.reference));
    if (matches.length !== 1) return { ...result, message: matches.length ? "This reference matches multiple orders. Use the full order UUID." : "No exact order match. Enter the full order ID from the dashboard." };
    const order = matches[0];
    result.order = order;
    const problem = orderProblem(order, row);
    if (problem) return { ...result, message: problem };
    const notification = notifications.find((item) => item.tracking_number === row.tracking);
    if (notification) {
      if (notification.order_id !== order.id || notification.carrier !== row.carrier) return { ...result, message: "This tracking number is already assigned to a different order or carrier." };
      if (notification.status === "accepted") return { ...result, status: "accepted", message: "Already accepted by Resend. This email will not be sent again." };
      if (!["saved", "failed"].includes(notification.status)) return { ...result, status: notification.status, message: "Sending or delivery outcome unconfirmed. Check Resend and the history before attempting any resend." };
    }
    const saved = notification?.status === "saved";
    return { ...result, status: saved ? "saved" : "ready", message: saved ? "Tracking saved. No email sent yet. You can send it now." : notification ? "Previous attempt was rejected by Resend. Review before retrying." : "Exact order match. Ready for your review.", snapshot: orderSnapshot(order), email: buildTrackingEmail(order, row) };
  });
}
function createShipmentTrackingHandler({ requireAdmin: requireAdmin2, repository, mailer }) {
  return async (request) => {
    if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
    if (request.method !== "POST") return json(405, { error: "Use POST." });
    let admin;
    try {
      admin = await requireAdmin2(request);
    } catch (error) {
      return json(error.message === "FORBIDDEN" ? 403 : error.message === "UNAUTHORIZED" ? 401 : 500, { error: "An enabled dashboard administrator must sign in." });
    }
    try {
      const reader = request.body?.getReader();
      if (!reader) return json(400, { error: "Missing request body." });
      let size = 0;
      const chunks = [];
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 2e5) {
          await reader.cancel();
          return json(413, { error: "Request too large. Review at most 100 rows at a time." });
        }
        chunks.push(value);
      }
      let body;
      try {
        body = JSON.parse(await new Blob(chunks).text());
      } catch {
        return json(400, { error: "Invalid JSON." });
      }
      if (!body || typeof body !== "object") return json(400, { error: "Invalid request." });
      if (body.action === "history") return json(200, { notifications: await repository.history() });
      if (body.action === "candidates") {
        const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
        const offset = body.offset ?? 0;
        if (!validEmail(email) || !Number.isSafeInteger(offset) || offset < 0 || offset > 1e5) return json(400, { error: "Choose a valid customer email and search page." });
        const page = await repository.findOrdersByEmail(email, offset);
        const matching = page.orders.filter((order) => order.customer_email?.toLowerCase() === email);
        const recorded = new Set(await repository.recordedOrderIds(matching.map((order) => order.id)));
        const orders = matching.map((order) => {
          const reason = orderProblem(order, { email });
          return { ...order, eligible: !reason, reason, tracking_recorded: recorded.has(order.id) };
        });
        return json(200, { orders, nextOffset: page.nextOffset });
      }
      if (body.action === "preview") {
        if (!Array.isArray(body.rows) || !body.rows.length || body.rows.length > 100 || body.rows.some((row) => !row || typeof row !== "object")) return json(400, { error: "Review 1\u2013100 shipments per request." });
        return json(200, { results: await reviewShipments(body.rows, repository) });
      }
      if (!["send", "save"].includes(body.action) || !body.row || !body.snapshot || body.row.mode !== "email" && !body.orderId) return json(400, { error: "Review the shipment before saving or sending." });
      const [review] = await reviewShipments([body.row], repository);
      if (review.status === "accepted") return json(200, { status: "accepted", message: review.message });
      if (!["ready", "saved"].includes(review.status)) return json(409, { error: review.message });
      const emailOnly = review.row.mode === "email";
      if (!emailOnly && review.order.id !== body.orderId || stable(body.snapshot) !== stable(review.snapshot)) return json(409, { error: "Details changed. Review this shipment again." });
      if (body.action === "save") {
        const saved = emailOnly ? await repository.recordEmail(review.row, review.snapshot, admin.id, false) : await repository.save(review.order.id, review.row, review.snapshot, admin.id);
        return json(200, { status: saved.notification.status, message: saved.notification.status === "saved" ? "Tracking saved. No email sent." : "Tracking is already saved. No new email sent." });
      }
      const preparedMailer = await mailer.prepare();
      const claim = emailOnly ? await repository.recordEmail(review.row, review.snapshot, admin.id, true) : await repository.claim(review.order.id, review.row, review.snapshot, admin.id);
      const record = claim.notification;
      if (!claim.claimed) return json(200, { status: record.status, message: "This shipment was already submitted. Check its history." });
      let outcome;
      try {
        const email = buildTrackingEmail(emailOnly ? { customer_email: record.recipient_email } : record.order_snapshot, review.row);
        const messageId = await preparedMailer.send(email, record.id);
        outcome = { status: "accepted", gmail_message_id: messageId, accepted_at: (/* @__PURE__ */ new Date()).toISOString(), error: null };
      } catch (error) {
        outcome = { status: error.definitelyRejected ? "failed" : "unknown", error: error.definitelyRejected ? "Resend rejected this request. Check the sender configuration or quota, then review and retry." : "Resend acceptance could not be confirmed. Check Resend before any resend." };
      }
      try {
        await repository.finish(record.id, record.attempt_token, outcome);
      } catch {
        return json(200, { status: "unknown", message: "The email request completed, but its receipt could not be saved. Check Resend and history; do not resend automatically." });
      }
      return json(200, { status: outcome.status, message: outcome.status === "accepted" ? "Resend accepted the tracking email." : outcome.error });
    } catch (error) {
      const messages = {
        ORDER_CHANGED_REVIEW_AGAIN: "Order details changed. Review again.",
        TRACKING_ALREADY_ASSIGNED: "This tracking number belongs to another order or carrier.",
        ORDER_NOT_ELIGIBLE: "This order is no longer eligible for a tracking email.",
        ORDER_NOT_FOUND: "The order no longer exists.",
        CUSTOMER_NOT_FOUND: "No customer with this email was found. Check the email column.",
        CUSTOMER_CHANGED_REVIEW_AGAIN: "Customer details changed. Review the shipment again.",
        MAIL_CONFIG: "Tracking email is not configured. Check the existing Resend secrets in Supabase.",
        MAIL_AUTH: "Resend authorization failed. Check the service account and delegated sender."
      };
      const known = Object.entries(messages).find(([code]) => String(error.message).includes(code));
      return json(known ? 409 : 503, { error: known ? known[1] : "Tracking service unavailable. Check the migration and Edge Function deployment, then refresh the review/history." });
    }
  };
}

// professor-dashboard-main/supabase/functions/_shared/shipment-tracking-repository.mjs
var ORDER_FIELDS = "id,stripe_session_id,customer_name,customer_email,created_at,quantity,status,payment_status,shipping_address,uploaded_xml_filename,design_name:metadata->>designName,temp_order_id:metadata->>tempOrderId";
var NOTIFICATION_FIELDS = "id,order_id,tracking_number,carrier,recipient_email,status,attempts,created_at,attempted_at,accepted_at,gmail_message_id,error";
function createTrackingRepository({ url, serviceKey, fetchImpl = fetch }) {
  async function rest(path, params = {}, options = {}) {
    if (!url || !serviceKey) throw new Error("DATABASE_CONFIG");
    const target = new URL(`${url.replace(/\/$/, "")}/rest/v1/${path}`);
    target.search = new URLSearchParams(params).toString();
    const response = await fetchImpl(target, {
      ...options,
      signal: AbortSignal.timeout(15e3),
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json", Prefer: "return=representation", ...options.headers }
    });
    if (!response.ok) {
      let code = "DATABASE_REQUEST_FAILED";
      try {
        const error = await response.json();
        const known = ["ORDER_CHANGED_REVIEW_AGAIN", "TRACKING_ALREADY_ASSIGNED", "ORDER_NOT_ELIGIBLE", "ORDER_NOT_FOUND", "CUSTOMER_NOT_FOUND", "CUSTOMER_CHANGED_REVIEW_AGAIN"];
        code = known.find((item) => String(error.message).includes(item)) || code;
      } catch {
      }
      throw new Error(code);
    }
    return response.json();
  }
  async function lookup(table, field, values, select) {
    const rows = [];
    for (let offset = 0; offset < values.length; offset += 50) {
      const chunk = values.slice(offset, offset + 50);
      const found = await rest(table, { select, [field]: `in.(${chunk.map((value) => `"${value}"`).join(",")})`, limit: "1000" });
      if (found.length === 1e3) throw new Error("AMBIGUOUS_LOOKUP_LIMIT");
      rows.push(...found);
    }
    return rows;
  }
  return {
    lookupCustomers: (emails) => rest("rpc/shipment_tracking_customers", {}, { method: "POST", body: JSON.stringify({ p_emails: emails }) }),
    recordEmail: (shipment, expected, actor, send) => rest("rpc/record_email_shipment", {}, {
      method: "POST",
      body: JSON.stringify({ p_email: shipment.email, p_tracking_number: shipment.tracking, p_carrier: shipment.carrier, p_expected: expected, p_actor: actor, p_send: send })
    }),
    async findOrdersByEmail(email, offset = 0) {
      if (!validEmail(email) || !Number.isSafeInteger(offset) || offset < 0 || offset > 1e5) throw new Error("INVALID_EMAIL_SEARCH");
      const literal = email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const rows = await rest("orders", { select: ORDER_FIELDS, customer_email: `imatch.^${literal}$`, order: "created_at.desc,id.desc", offset: String(offset), limit: "51" });
      return { orders: rows.slice(0, 50).filter((order) => order.customer_email?.toLowerCase() === email.toLowerCase()), nextOffset: rows.length > 50 ? offset + 50 : null };
    },
    async lookupOrders(references) {
      const groups = ["id", "stripe_session_id", "metadata->>tempOrderId"];
      const results = await Promise.all(groups.map((field) => lookup("orders", field, references.filter((value) => referenceType(value) === field), ORDER_FIELDS)));
      return [...new Map(results.flat().map((row) => [row.id, row])).values()];
    },
    async recordedOrderIds(orderIds) {
      const notified = /* @__PURE__ */ new Set();
      for (let offset = 0; offset < orderIds.length; offset += 50) {
        const ids = orderIds.slice(offset, offset + 50);
        let after;
        while (true) {
          const rows = await rest("shipment_tracking_notifications", {
            select: "id,order_id",
            status: "in.(saved,accepted)",
            order_id: `in.(${ids.join(",")})`,
            order: "id.asc",
            limit: "500",
            ...after ? { id: `gt.${after}` } : {}
          });
          rows.forEach((row) => notified.add(row.order_id));
          if (rows.length < 500 || ids.every((id) => notified.has(id))) break;
          after = rows.at(-1).id;
        }
      }
      return [...notified];
    },
    lookupNotifications: (values) => lookup("shipment_tracking_notifications", "tracking_number", values, NOTIFICATION_FIELDS),
    history: () => rest("shipment_tracking_notifications", { select: NOTIFICATION_FIELDS, order: "created_at.desc", limit: "100" }),
    save: (orderId, shipment, expected, actor) => rest("rpc/save_order_shipment", {}, {
      method: "POST",
      body: JSON.stringify({ p_order_id: orderId, p_tracking_number: shipment.tracking, p_carrier: shipment.carrier, p_expected: expected, p_actor: actor })
    }),
    claim: (orderId, shipment, expected, actor) => rest("rpc/claim_shipment_tracking_notification", {}, {
      method: "POST",
      body: JSON.stringify({ p_order_id: orderId, p_tracking_number: shipment.tracking, p_carrier: shipment.carrier, p_expected: expected, p_actor: actor })
    }),
    async finish(id, token, outcome) {
      const rows = await rest("shipment_tracking_notifications", { id: `eq.${id}`, attempt_token: `eq.${token}`, status: "eq.sending" }, { method: "PATCH", body: JSON.stringify(outcome) });
      if (rows.length !== 1) throw new Error("RECEIPT_NOT_SAVED");
    }
  };
}

// professor-dashboard-main/supabase/functions/_shared/shipment-tracking-mailer.mjs





function createTrackingMailer({env,fetchImpl=fetch}) { return {async prepare(){const config=resendConfig(env);return {send:(email,id)=>sendResendMessage({...config,...email,replyTo:'support@tcgplaytest.com',idempotencyKey:'tcgp-tracking-'+id},fetchImpl)};}};}

// professor-dashboard-main/supabase/functions/shipment-tracking/index.ts
Deno.serve(createShipmentTrackingHandler({
  requireAdmin,
  repository: createTrackingRepository({
    url: Deno.env.get("SUPABASE_URL"),
    serviceKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")
  }),
  mailer: createTrackingMailer({ env: (name) => Deno.env.get(name) })
}));
