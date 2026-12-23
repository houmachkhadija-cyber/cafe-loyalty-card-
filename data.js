// Data layer: local demo + Supabase REST (fetch only, no CDN/SDK).
// Public publishable/anon key only; RLS + RPCs decide. Never service_role.
window.CafeData = {
  mode: () => (window.CAFE_CONFIG || {}).mode || "local",
  load(key, seed) { try { const r = localStorage.getItem(key); return r ? JSON.parse(r) : seed(); } catch (e) { return seed(); } },
  save(key, state) { localStorage.setItem(key, JSON.stringify(state)); },
  idempotencyKey() { return crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random().toString(16).slice(2); },
};

window.CafeRemote = (() => {
  const cfg = window.CAFE_CONFIG || {};
  const base = (cfg.supabaseUrl || "").replace(/\/$/, "");
  const key = cfg.supabaseAnonKey || "";
  const SESSION_KEY = "cafe-supabase-session";
  let session = null;
  try { session = JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch (e) {}
  const configured = () => cfg.mode === "supabase" && /^https:\/\//.test(base) && key.length > 10;
  function saveSession(s) { session = s; if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s)); else localStorage.removeItem(SESSION_KEY); }
  async function ensureFresh(){ if(!session?.refresh_token) return; const exp=session.expires_at?session.expires_at*1000:0; if(exp && exp-Date.now()>60000) return;
    try{const r=await fetch(base+"/auth/v1/token?grant_type=refresh_token",{method:"POST",headers:{apikey:key,"Content-Type":"application/json"},body:JSON.stringify({refresh_token:session.refresh_token})}); if(r.ok)saveSession(await r.json()); else saveSession(null);}catch(e){} }
  async function req(path, opts = {}) { if(opts.auth) await ensureFresh();
    if (!configured()) throw new Error("Supabase غير مهيأ");
    const headers = { apikey: key, "Content-Type": "application/json", ...(opts.headers || {}) };
    headers.Authorization = "Bearer " + (opts.auth && session?.access_token ? session.access_token : key);
    const ctrl=new AbortController(); const timer=setTimeout(()=>ctrl.abort(),15000); let res; try{res=await fetch(base + path, { method: opts.method || "GET", headers, body: opts.body ? JSON.stringify(opts.body) : undefined, signal:ctrl.signal });}catch(e){throw new Error(e.name==="AbortError"?"انتهت مهلة الاتصال، تحقق من الإنترنت وحاول مجددًا":e.message);}finally{clearTimeout(timer);}
    const text = await res.text();
    let data = null; try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
    if (!res.ok) throw new Error((data && (data.message || data.msg || data.error_description)) || ("HTTP " + res.status));
    return data;
  }
  const rpc = (name, body, auth) => req("/rest/v1/rpc/" + name, { method: "POST", body, auth });
  return {
    configured,
    user: () => session?.user || null,
    async cafe(slug) {
      const q = (cols) => req("/rest/v1/cafes?select=" + cols + "&slug=eq." + encodeURIComponent(slug) + "&limit=1");
      try { const rows = await q("id,slug,name,business_type,stamps_needed,reward,inactive_days"); return Array.isArray(rows) ? rows[0] || null : null; }
      catch (e) { const rows = await q("id,slug,name,stamps_needed,reward,inactive_days"); return Array.isArray(rows) ? rows[0] || null : null; }
    },
    // Owner sees ONLY own businesses: RLS own_membership + member cafe read.
    myBusinesses: () => req("/rest/v1/memberships?select=role,cafes(id,slug,name,business_type,stamps_needed,reward)", { auth: true }),
    adminCreateBusiness: (b) => rpc("admin_create_business", { p_slug: b.slug, p_name: b.name, p_business_type: b.businessType, p_owner_email: b.ownerEmail, p_stamps_needed: b.stampsNeeded, p_reward: b.reward }, true),
    claimInvitation: (slug) => rpc("claim_business_invitation", { p_slug: slug }, true),
    join: (slug, name, phone, consent) => rpc("join_cafe", { p_slug: slug, p_name: name, p_phone: phone, p_consent: !!consent }),
    claimStamp: (customerId) => rpc("claim_daily_stamp", { p_customer: customerId, p_key: CafeData.idempotencyKey() }),
    addStamp: (customerId) => rpc("add_stamp", { p_customer: customerId, p_key: CafeData.idempotencyKey() }, true),
    redeem: (customerId) => rpc("redeem_reward", { p_customer: customerId, p_key: CafeData.idempotencyKey() }, true),
    async signIn(email, password) {
      const s = await req("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password } });
      saveSession(s); return s.user;
    },
    signOut() { saveSession(null); },
    customers: (cafeUuid) => req("/rest/v1/customers?select=*&cafe_id=eq." + cafeUuid + "&order=created_at.asc&limit=1000", { auth: true }),
    transactions: (cafeUuid) => req("/rest/v1/transactions?select=*&cafe_id=eq." + cafeUuid + "&order=created_at.desc&limit=30", { auth: true }),
    updateCafe: (cafeUuid, patch) => req("/rest/v1/cafes?id=eq." + cafeUuid, { method: "PATCH", body: patch, auth: true, headers: { Prefer: "return=representation" } }),
  };
})();
