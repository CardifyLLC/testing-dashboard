import test from 'node:test';
import assert from 'node:assert/strict';
import {createEnvelopeMailer} from '../supabase/functions/_shared/envelope-mailer.mjs';
import {sendResendMessage} from '../supabase/functions/_shared/resend-mailer.mjs';
const email={to:'reader@example.invalid',subject:'Report — £12.34',text:'Cash after refunds: £12.34\nDetails follow.'};
const config={apiKey:'re_fixture',senderEmail:'sender@example.invalid'};
test('Resend keeps full UTF-8 text and HTML and uses the durable delivery ID',async()=>{
 let calls=0;const mailer=await createEnvelopeMailer({env:n=>({RESEND_API_KEY:config.apiKey,RESEND_FROM_EMAIL:config.senderEmail})[n],fetchImpl:async(url,options)=>{
  calls++;assert.equal(url,'https://api.resend.com/emails');assert.equal(options.headers['Idempotency-Key'],'tcgp-envelope-report-1');
  const body=JSON.parse(options.body);assert.equal(body.text,email.text);assert.equal(body.html,'<h1>£12.34</h1>');assert.deepEqual(body.to,[email.to]);assert.equal(body.reply_to,'support@tcgplaytest.com');return Response.json({id:'receipt'});
 }}).prepare();assert.equal(await mailer.send({...email,html:'<h1>£12.34</h1>'},'report-1'),'receipt');assert.equal(calls,1);
});
test('invalid configuration and injected headers fail before network',async()=>{
 await assert.rejects(()=>createEnvelopeMailer({env:()=>undefined,fetchImpl:()=>assert.fail()}).prepare(),/MAIL_CONFIG/);
 await assert.rejects(()=>sendResendMessage({...config,...email,subject:'Report\r\nBcc: x@example.invalid'},()=>assert.fail()),/Invalid email/);
});
test('rejections and uncertain sends remain distinct without provider data leakage or retries',async()=>{
 for(const status of [400,401,403,409,422,429,500]){let calls=0;await assert.rejects(()=>sendResendMessage({...config,...email},async()=>{calls++;return Response.json({error:'private-secret'}, {status});}),e=>{assert.equal(e.definitelyRejected,[400,401,403,422,429].includes(status));assert.ok(!e.message.includes('private-secret'));return true;});assert.equal(calls,1);}
 for(const fn of [async()=>{throw Error('secret');},async()=>Response.json({})])await assert.rejects(()=>sendResendMessage({...config,...email},fn),e=>e.definitelyRejected===false&&e.retrySafe===false);
});
