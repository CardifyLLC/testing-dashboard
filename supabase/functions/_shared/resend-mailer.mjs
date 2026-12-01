// Shared by Node server routes and Supabase Edge Functions. Never return provider
// response bodies: they may contain addresses, message content, or credentials.
const emailAddress = value => typeof value === 'string' && value.length <= 254
  && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$/.test(value);

export function resendConfig(env) {
  const apiKey = env('RESEND_API_KEY');
  const senderEmail = env('RESEND_FROM_EMAIL') || 'professor@tcgplaytest.com';
  if (typeof apiKey !== 'string' || !apiKey.startsWith('re_') || /\s/.test(apiKey) || !emailAddress(senderEmail)) {
    throw Object.assign(new Error('MAIL_CONFIG'), { definitelyRejected: true, retrySafe: true });
  }
  return { apiKey, senderEmail };
}

export async function sendResendMessage(options, fetchImpl = fetch) {
  // This repository is testing-only: never deliver notifications to customers.
  const allowed = new Set(['professor@tcgplaytest.com', 'placeparks@gmail.com']);
  if (!allowed.has(String(options.to || '').trim().toLowerCase())) {
    throw Object.assign(new Error('Testing email recipient is not approved.'), { code: 'MAIL_RECIPIENT_BLOCKED', definitelyRejected: true, retrySafe: false });
  }
  const notice = 'TESTING SITE ONLY - This message does not confirm a production account, order, or wallet change.';
  options = { ...options, subject: `[TEST] ${options.subject}`, senderName: 'TCGPlaytest Testing',
    ...(typeof options.text === 'string' ? { text: `${notice}\n\n${options.text}` } : {}),
    ...(typeof options.html === 'string' ? { html: `<p><strong>${notice}</strong></p>${options.html}` } : {}) };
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
