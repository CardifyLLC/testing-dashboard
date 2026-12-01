import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const migration=await readFile(new URL('../supabase/migrations/20261201192740_report_daily_email_limit.sql',import.meta.url),'utf8');
test('daily claims prevent duplicate analytics emails across jobs and normalized addresses',async()=>{
 const db=new PGlite();try{
 await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; GRANT USAGE ON SCHEMA public TO service_role,anon,authenticated; CREATE TABLE report_deliveries(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), recipient text NOT NULL,status text DEFAULT 'pending',updated_at timestamptz DEFAULT now(),send_attempts int DEFAULT 0);GRANT ALL ON report_deliveries TO service_role;");
 await db.exec(migration);await db.exec('SET ROLE service_role');
 const add=async(recipient)=>(await db.query('INSERT INTO report_deliveries(recipient) VALUES($1) RETURNING id',[recipient])).rows[0].id;
 const a=await add('Owner@example.invalid'),b=await add(' owner@example.invalid ');
 const claim=id=>db.query("UPDATE report_deliveries SET status='sending',send_attempts=send_attempts+1 WHERE id=$1",[id]);
 const results=await Promise.allSettled([claim(a),claim(b)]);assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 const winner=results[0].status==='fulfilled'?a:b,loser=winner===a?b:a;
 await db.query("UPDATE report_deliveries SET status='failed' WHERE id=$1",[winner]);await claim(winner);
 await db.query("UPDATE report_deliveries SET status='uncertain' WHERE id=$1",[winner]);await assert.rejects(()=>claim(loser),/REPORT_DAILY_EMAIL_LIMIT/);
 await claim(await add('another@example.invalid'));
 await db.exec('RESET ROLE; SET ROLE anon');await assert.rejects(()=>db.query('SELECT * FROM report_daily_email_claims'),/permission denied/);
 await db.exec('RESET ROLE');await db.exec("UPDATE report_daily_email_claims SET email_day=email_day-1");await db.exec('SET ROLE service_role');await claim(loser);
 }finally{await db.close();}
});
test('migration preserves an already sent or uncertain email for today',async()=>{
 const db=new PGlite();try{await db.exec("CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;CREATE TABLE report_deliveries(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),recipient text,status text,updated_at timestamptz DEFAULT now(),send_attempts int);INSERT INTO report_deliveries(recipient,status)VALUES('owner@example.invalid','sent'),('owner@example.invalid','uncertain');");await db.exec(migration);assert.equal((await db.query('SELECT count(*)::int n FROM report_daily_email_claims')).rows[0].n,1);}finally{await db.close();}
});
