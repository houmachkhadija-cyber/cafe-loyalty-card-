// Data layer abstraction: UI talks to this, not storage directly.
// Local adapter now; Supabase adapter implements same methods via RPCs
// add_stamp / redeem_reward (server decides, idempotency_key prevents doubles).
window.CafeData={
 mode:()=> (window.CAFE_CONFIG||{}).mode||"local",
 load(key,seed){try{const r=localStorage.getItem(key);return r?JSON.parse(r):seed()}catch(e){return seed()}},
 save(key,state){localStorage.setItem(key,JSON.stringify(state))},
 idempotencyKey(){return crypto.randomUUID?crypto.randomUUID():Date.now()+"-"+Math.random().toString(16).slice(2)}
};
