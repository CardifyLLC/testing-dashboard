import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { generateKeyPairSync, webcrypto } from 'node:crypto';

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const credentials = JSON.stringify({ client_email: 'mailer@example.invalid', private_key: keys.privateKey.export({format:'pem',type:'pkcs8'}) });
const privatePayload = 'provider-private-payload-must-not-be-returned';
const fixturePrefix = process.env.GMAIL_EDGE_FIXTURE_PREFIX;
function setup(slug, fetch, authorized = true) {
  const source = fs.readFileSync(fixturePrefix ? `${fixturePrefix}-${slug}.ts` : new URL(`../supabase/functions/${slug}/index.ts`, import.meta.url), 'utf8');
  let handler;
  const env = { SUPABASE_URL:'https://db.example.invalid', SUPABASE_SERVICE_ROLE_KEY:'fixture-service', GMAIL_SERVICE_ACCOUNT_JSON:credentials };
  const context = { fetch, crypto:webcrypto, TextEncoder, URLSearchParams, Response, Request, Uint8Array, atob, btoa, console,
    requireAdmin:async()=>{if(!authorized)throw new Error('UNAUTHORIZED');return {id:'test-admin'};},
    adminAuthError:()=>Response.json({error:'Authentication required.'},{status:401}),
    Deno:{env:{get:name=>env[name]},serve:fn=>{handler=fn;}} };
  // QR generation is unrelated to these mail boundaries and is never invoked.
  vm.runInNewContext(stripTypeScriptTypes(source.replace(/^import .*requireAdmin.*\r?\n/m,'').replace(/^import QRCode.*\r?\n/m,''))+
    '\nglobalThis.tokenTest = getGmailAccessToken; globalThis.sendTest = sendGmailMessage;', context);
  return { context, run:()=>handler(new Request('https://function.example.invalid',{method:'POST',headers:{Authorization:'Bearer fixture-admin','Content-Type':'application/json'},body:JSON.stringify({recipient:'customer@example.invalid',amount:58})})) };
}
const response = (body,status=200)=>Response.json(body,{status});
for(const slug of ['grant-prints','affiliate-request-action']) {
  test(`${slug}: rejected OAuth hides the signed assertion and provider details`,async()=>{
    let assertion;
    const {context}=setup(slug,async(url,options)=>{
      assert.equal(url,'https://oauth2.googleapis.com/token');assertion=options.body.get('assertion');
      return response({error:'invalid_grant',error_description:`${privatePayload}: ${assertion}`},400);
    });
    await assert.rejects(()=>context.tokenTest(credentials,'sender@example.invalid'),error=>{
      assert.match(error.message,/authorization failed.*400/);assert.ok(!error.message.includes(assertion));assert.ok(!error.message.includes(privatePayload));return true;
    });
  });
  test(`${slug}: Gmail delivery rejection hides the provider response`,async()=>{
    const {context}=setup(slug,async()=>response({error:{message:privatePayload}},403));
    await assert.rejects(()=>context.sendTest({accessToken:'fake',senderEmail:'sender@example.invalid',to:'customer@example.invalid',subject:'Test',text:'Test'}),error=>{
      assert.match(error.message,/HTTP 403/);assert.ok(!error.message.includes(privatePayload));return true;
    });
  });
}
test('mail failure preserves a single completed grant and returns a safe warning',async()=>{
  let grants=0,sends=0;
  const {run}=setup('grant-prints',async(url)=>{
    if(url.includes('/rest/v1/profiles?'))return response([{id:'test-profile',email:'customer@example.invalid',full_name:'Fixture'}]);
    if(url.endsWith('/rpc/grant_prints_admin')){grants++;return response([{resulting_balance:80}]);}
    if(url==='https://oauth2.googleapis.com/token')throw new Error(privatePayload);
    sends++;throw new Error('Unexpected request');
  });
  const result=await run();const data=await result.json();
  assert.equal(result.status,200);assert.equal(data.success,true);assert.equal(data.resultingBalance,80);
  assert.equal(data.emailSent,false);assert.match(data.emailWarning,/Do not repeat the grant/);
  assert.ok(!JSON.stringify(data).includes(privatePayload));assert.equal(grants,1);assert.equal(sends,0);
});
test('successful notification still follows a single grant',async()=>{
  let grants=0,sends=0;
  const {run}=setup('grant-prints',async(url)=>{
    if(url.includes('/rest/v1/profiles?'))return response([{id:'test-profile',email:'customer@example.invalid',full_name:'Fixture'}]);
    if(url.endsWith('/rpc/grant_prints_admin')){grants++;return response([{resulting_balance:80}]);}
    if(url==='https://oauth2.googleapis.com/token')return response({access_token:'fake-test-token'});
    if(url==='https://gmail.googleapis.com/gmail/v1/users/me/messages/send'){sends++;return response({id:'fake-receipt'});}
    throw new Error('Unexpected request');
  });
  const data=await(await run()).json();assert.equal(data.emailSent,true);assert.equal(data.emailMessageId,'fake-receipt');
  assert.equal(data.emailWarning,null);assert.equal(grants,1);assert.equal(sends,1);
});
test('unauthenticated invocation cannot grant or email',async()=>{
  const {run}=setup('grant-prints',()=>assert.fail('No network expected'),false);
  assert.equal((await run()).status,401);
});

