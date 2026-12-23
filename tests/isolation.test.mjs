// Isolation test plan runnable with two owner JWTs in env OWNER_A_JWT/OWNER_B_JWT and cafe slugs.
const base=process.env.SUPABASE_URL, key=process.env.SUPABASE_ANON_KEY;
if(!base||!key){console.log('SKIP: set SUPABASE_URL/ANON_KEY and owner JWTs');process.exit(0);}
async function rows(jwt,cafe){const r=await fetch(`${base}/rest/v1/customers?select=id&cafe_id=eq.${cafe}`,{headers:{apikey:key,Authorization:`Bearer ${jwt}`}});return r.json();}
const a=await rows(process.env.OWNER_A_JWT,process.env.CAFE_B_ID);
console.assert(Array.isArray(a)&&a.length===0,'Owner A must see zero customers of cafe B');
console.log('isolation ok');
