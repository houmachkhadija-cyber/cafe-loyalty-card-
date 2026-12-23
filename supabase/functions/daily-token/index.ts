// Supabase Edge Function: daily HMAC token. Secrets via env only: DAILY_TOKEN_SECRET, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
const enc=new TextEncoder();
async function hmac(secret:string,msg:string){const k=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);const s=await crypto.subtle.sign('HMAC',k,enc.encode(msg));return btoa(String.fromCharCode(...new Uint8Array(s))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');}
function today(){return new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Casablanca'}).format(new Date());}
function eq(a:string,b:string){if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}
Deno.serve(async req=>{
 const secret=Deno.env.get('DAILY_TOKEN_SECRET'); if(!secret) return Response.json({error:'not configured'},{status:500});
 const body=await req.json().catch(()=>({})); const cafe=String(body.cafe||''); if(!cafe) return Response.json({error:'cafe required'},{status:400});
 const date=today(); const token=await hmac(secret,`${cafe}|${date}`);
 if(body.action==='issue'){ // TODO: verify caller is member via Authorization JWT before issuing in production
   return Response.json({cafe,date,token});}
 if(body.action==='verify'){return Response.json({valid:eq(String(body.token||''),token),date});}
 return Response.json({error:'action issue|verify'},{status:400});
});
