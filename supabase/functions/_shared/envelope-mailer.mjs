import { resendConfig, sendResendMessage } from './resend-mailer.mjs';

export function createEnvelopeMailer({ env, fetchImpl = fetch }) {
  return { async prepare() {
    const config = resendConfig(env);
    return { send: (email, id) => sendResendMessage({ ...config, ...email,
      replyTo: 'support@tcgplaytest.com', idempotencyKey: 'tcgp-envelope-' + id }, fetchImpl) };
  } };
}
