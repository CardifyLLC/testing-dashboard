// Legacy diagnostic mail endpoint is disabled. Customer notifications use their authenticated business routes.
Deno.serve(() => Response.json({error:'Diagnostic email resend is disabled. Use the authenticated notification flow.'},{status:410,headers:{'Cache-Control':'no-store'}}));
