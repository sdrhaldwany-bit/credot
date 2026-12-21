const ORIGIN = "https://credot.pages.dev";
const API = "https://credot-api.sdrhaldwane.workers.dev";
const enc = new TextEncoder();
const hexBytes = (hex) => Uint8Array.from(hex.match(/.{2}/g)||[],x=>parseInt(x,16));
const json = (data,status=200) => Response.json(data,{status});
async function ensureWallet(env,user) {
 const uid=String(user.id);
 await env.CREDOT_DB.prepare("INSERT INTO users(discord_id,username,avatar_hash) VALUES(?,?,?) ON CONFLICT(discord_id) DO UPDATE SET username=excluded.username,avatar_hash=COALESCE(excluded.avatar_hash,users.avatar_hash)").bind(uid,user.username||"Discord user",user.avatar||null).run();
 await env.CREDOT_DB.prepare("INSERT INTO wallets(discord_id,balance) VALUES(?,0) ON CONFLICT(discord_id) DO NOTHING").bind(uid).run();
 const grantId=crypto.randomUUID();
 await env.CREDOT_DB.batch([
  env.CREDOT_DB.prepare("INSERT INTO ledger(id,idempotency_key,to_discord_id,amount,kind,reference) VALUES(?,? ,?,1000,'grant','welcome') ON CONFLICT(idempotency_key) DO NOTHING").bind(grantId,"welcome:"+uid,uid),
  env.CREDOT_DB.prepare("UPDATE wallets SET balance=balance+1000,updated_at=datetime('now') WHERE discord_id=? AND EXISTS(SELECT 1 FROM ledger WHERE id=?)").bind(uid,grantId)
 ]);
 const wallet=await env.CREDOT_DB.prepare("SELECT balance FROM wallets WHERE discord_id=?").bind(uid).first();
 return wallet?.balance||0;
}
async function discordInteraction(request,env) {
 const sig=request.headers.get("X-Signature-Ed25519"), ts=request.headers.get("X-Signature-Timestamp");
 const raw=await request.text();
 if(!sig||!ts) return new Response("bad request",{status:400});
 if(Math.abs(Date.now()/1000-Number(ts))>300) return new Response("stale request",{status:401});
 try {
  const key=await crypto.subtle.importKey("raw",hexBytes(env.DISCORD_PUBLIC_KEY),{name:"Ed25519"},false,["verify"]);
  const valid=await crypto.subtle.verify({name:"Ed25519"},key,hexBytes(sig),enc.encode(ts+raw));
  if(!valid) return new Response("invalid signature",{status:401});
 } catch { return new Response("signature verification failed",{status:401}); }
 const i=JSON.parse(raw);
 if(i.type===1) return Response.json({type:1});
 if(i.type!==2) return Response.json({type:4,data:{content:"هذا التفاعل غير مدعوم.",flags:64}});
 const name=i.data?.name, actor=i.member?.user||i.user, uid=actor?.id;
 if(!uid) return Response.json({type:4,data:{content:"تعذر تحديد حسابك.",flags:64}});
 try {
  const balance=await ensureWallet(env,actor);
  if(name==="balance") {
   return Response.json({type:4,data:{content:"رصيدك في CREDOT: **"+balance.toLocaleString("en-US")+" CR**\n🎁 مكافأة البداية: 1,000 CR لكل مستخدم مرة واحدة فقط.",flags:64}});
  }
  if(name==="transfer") {
   const opts=i.data.options||[];
   const target=String(opts.find(x=>x.name==="member")?.value||"");
   const amount=Number(opts.find(x=>x.name==="amount")?.value);
   if(!/^[0-9]{17,20}$/.test(target)||target===uid||!Number.isSafeInteger(amount)||amount<1||amount>1000000) {
    return Response.json({type:4,data:{content:"اختر عضواً صحيحاً وحدد مبلغاً بين 1 و1,000,000 CR.",flags:64}});
   }
   const recipient=i.data.resolved?.users?.[target]||{id:target,username:"Discord user"};
   await ensureWallet(env,recipient);
   const id=crypto.randomUUID();
   const result=await env.CREDOT_DB.batch([
    env.CREDOT_DB.prepare("UPDATE wallets SET balance=balance-?,updated_at=datetime('now') WHERE discord_id=? AND balance>=?").bind(amount,uid,amount),
    env.CREDOT_DB.prepare("INSERT INTO ledger(id,idempotency_key,from_discord_id,to_discord_id,amount,kind,reference) SELECT ?,?,?,?,?,'transfer','discord' WHERE changes()=1").bind(id,"discord-transfer:"+id,uid,target,amount),
    env.CREDOT_DB.prepare("UPDATE wallets SET balance=balance+?,updated_at=datetime('now') WHERE discord_id=? AND EXISTS(SELECT 1 FROM ledger WHERE id=?)").bind(amount,target,id)
   ]);
   const ok=(result?.[1]?.meta?.changes||0)>0;
   if(!ok) {
    const current=await env.CREDOT_DB.prepare("SELECT balance FROM wallets WHERE discord_id=?").bind(uid).first();
    return Response.json({type:4,data:{content:"رصيدك غير كافٍ. رصيدك الحالي **"+(current?.balance||0).toLocaleString("en-US")+" CR**.",flags:64}});
   }
   return Response.json({type:4,data:{content:"✅ تم تحويل **"+amount.toLocaleString("en-US")+" CR** إلى "+(recipient.username?"@"+recipient.username:"العضو المحدد")+".",flags:64}});
  }
  return Response.json({type:4,data:{content:"استخدم /balance لعرض رصيدك أو /transfer للتحويل.",flags:64}});
 } catch(e) {
  return Response.json({type:4,data:{content:"حدث خطأ أثناء تنفيذ العملية. حاول مرة أخرى.",flags:64}});
 }
}
async function ensureCommands(env) {
 if (!env.DISCORD_BOT_TOKEN || !env.DISCORD_CLIENT_ID) return {ok:false,reason:"missing_discord_credentials"};
 const commands=[
  {name:"balance",description:"عرض رصيدك ومكافأة البداية"},
  {name:"transfer",description:"تحويل CR إلى عضو",options:[
   {type:6,name:"member",description:"اختر العضو المستلم",required:true},
   {type:4,name:"amount",description:"عدد CR المراد تحويله",required:true,min_value:1,max_value:1000000}
  ]}
 ];
 const res=await fetch("https://discord.com/api/v10/applications/"+env.DISCORD_CLIENT_ID+"/commands",{
  method:"PUT",headers:{"Authorization":"Bot "+env.DISCORD_BOT_TOKEN,"Content-Type":"application/json"},body:JSON.stringify(commands)
 });
 const raw=await res.text();
 if(!res.ok) {
  let detail="Discord rejected command registration", validation=null;
  try { const data=JSON.parse(raw); detail=data.message||detail; validation=data.errors||null; } catch {}
  return {ok:false,status:res.status,error:detail,validation};
 }
 let registered=[];
 try { registered=JSON.parse(raw); } catch {}
 return {ok:true,count:Array.isArray(registered)?registered.length:commands.length,names:Array.isArray(registered)?registered.map(x=>x.name):commands.map(x=>x.name)};
}

const headers=(origin)=>({"Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Methods":"GET,POST,OPTIONS","Access-Control-Allow-Headers":"Content-Type,Authorization","Vary":"Origin","Cache-Control":"no-store"});
const apiJson=(data,status=200)=>Response.json(data,{status,headers:headers(ORIGIN)});
async function sha256(v){const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v));return [...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,"0")).join("")}
const randomWebToken=()=>{const a=new Uint8Array(32);crypto.getRandomValues(a);return btoa(String.fromCharCode(...a)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"")};
async function webSession(req,env){const h=req.headers.get("Authorization")||"";if(!h.startsWith("Bearer "))return null;return env.CREDOT_DB.prepare("SELECT u.discord_id,u.username,u.avatar_hash,w.balance FROM web_sessions s JOIN users u ON u.discord_id=s.discord_id JOIN wallets w ON w.discord_id=u.discord_id WHERE s.token_hash=? AND s.expires_at>?").bind(await sha256(h.slice(7)),Math.floor(Date.now()/1000)).first()}
async function webWallet(env,user){await ensureWallet(env,user)}

export default {
 async fetch(request,env) {
  const url=new URL(request.url), path=url.pathname;
  if(request.method==="OPTIONS") return new Response(null,{status:204,headers:headers(ORIGIN)});
  if(path==="/api/health"&&request.method==="GET") {
   try {
    const row=await env.CREDOT_DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='wallets'").first();
    const ready=!!(env.DISCORD_CLIENT_ID&&env.DISCORD_BOT_TOKEN&&env.CREDOT_DB);
    let discordCommands;
    try { discordCommands=await ensureCommands(env); }
    catch (e) { discordCommands={ok:false,error:"registration_request_failed"}; }
    return json({ok:true,service:"CREDOT API",database:!!row,currency:"CR",mode:ready?"bot_only":"setup",discordInteractions:!!env.DISCORD_PUBLIC_KEY,discordCommands});
   } catch { return json({ok:false,error:"Database unavailable"},503); }
  }
  if(path==="/api/discord/interactions"&&request.method==="POST") return discordInteraction(request,env);

  if(path==="/api/auth/login"&&request.method==="GET"){const state=randomWebToken();await env.CREDOT_DB.prepare("INSERT INTO oauth_states(state,expires_at) VALUES(?,?)").bind(state,Math.floor(Date.now()/1000)+600).run();const q=new URLSearchParams({client_id:env.DISCORD_CLIENT_ID,redirect_uri:"https://credot-api.sdrhaldwane.workers.dev/api/auth/callback",response_type:"code",scope:"identify",state});return Response.redirect("https://discord.com/oauth2/authorize?"+q,302)}
  if(path==="/api/auth/callback"&&request.method==="GET"){const code=url.searchParams.get("code"),state=url.searchParams.get("state"),st=await env.CREDOT_DB.prepare("SELECT state FROM oauth_states WHERE state=? AND expires_at>?").bind(state,Math.floor(Date.now()/1000)).first();if(!code||!st)return new Response("انتهت جلسة الدخول. حاول مرة أخرى.",{status:400});await env.CREDOT_DB.prepare("DELETE FROM oauth_states WHERE state=?").bind(state).run();const f=new URLSearchParams({client_id:env.DISCORD_CLIENT_ID,client_secret:env.DISCORD_CLIENT_SECRET,grant_type:"authorization_code",code,redirect_uri:"https://credot-api.sdrhaldwane.workers.dev/api/auth/callback"});const tr=await fetch("https://discord.com/api/v10/oauth2/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:f});if(!tr.ok)return new Response("فشل تسجيل الدخول.",{status:502});const tok=await tr.json(),mr=await fetch("https://discord.com/api/v10/users/@me",{headers:{Authorization:"Bearer "+tok.access_token}});if(!mr.ok)return new Response("تعذر التحقق من حساب Discord.",{status:502});const me=await mr.json();await webWallet(env,me);const one=randomWebToken();await env.CREDOT_DB.prepare("INSERT INTO login_codes(code_hash,discord_id,expires_at) VALUES(?,?,?)").bind(await sha256(one),me.id,Math.floor(Date.now()/1000)+180).run();return Response.redirect(ORIGIN+"/?login_code="+encodeURIComponent(one),302)}
  if(path==="/api/auth/exchange"&&request.method==="POST"){const b=await request.json(),code=String(b.code||""),h=await sha256(code),row=await env.CREDOT_DB.prepare("SELECT discord_id FROM login_codes WHERE code_hash=? AND used=0 AND expires_at>?").bind(h,Math.floor(Date.now()/1000)).first();if(!row)return apiJson({error:"login_code_expired"},401);const token=randomWebToken(),r=await env.CREDOT_DB.batch([env.CREDOT_DB.prepare("UPDATE login_codes SET used=1 WHERE code_hash=? AND used=0").bind(h),env.CREDOT_DB.prepare("INSERT INTO web_sessions(token_hash,discord_id,expires_at) SELECT ?,?,? WHERE changes()=1").bind(await sha256(token),row.discord_id,Math.floor(Date.now()/1000)+604800)]);if(!(r?.[1]?.meta?.changes>0))return apiJson({error:"login_code_used"},401);return apiJson({ok:true,token})}
  if(path==="/api/auth/me"&&request.method==="GET"){const s=await webSession(request,env);if(!s)return apiJson({error:"unauthorized"},401);return apiJson({user:{id:s.discord_id,username:s.username,avatar:s.avatar_hash?"https://cdn.discordapp.com/avatars/"+s.discord_id+"/"+s.avatar_hash+".png?size=96":null},balance:s.balance})}
  if(path==="/api/auth/logout"&&request.method==="POST"){const h=(request.headers.get("Authorization")||"").slice(7);if(h)await env.CREDOT_DB.prepare("DELETE FROM web_sessions WHERE token_hash=?").bind(await sha256(h)).run();return apiJson({ok:true})}
  if(path==="/api/users/search"&&request.method==="GET"){const s=await webSession(request,env);if(!s)return apiJson({error:"unauthorized"},401);const q=(url.searchParams.get("q")||"").trim().replace(/^@/,"");if(q.length<2||q.length>32)return apiJson({users:[]});const r=await env.CREDOT_DB.prepare("SELECT discord_id,username,avatar_hash FROM users WHERE discord_id<>? AND (lower(username) LIKE '%'||lower(?)||'%' OR discord_id=?) ORDER BY CASE WHEN lower(username)=lower(?) THEN 0 ELSE 1 END LIMIT 8").bind(s.discord_id,q,q,q).all();return apiJson({users:(r.results||[]).map(x=>({id:x.discord_id,username:x.username,avatar:x.avatar_hash?"https://cdn.discordapp.com/avatars/"+x.discord_id+"/"+x.avatar_hash+".png?size=64":null}))})}
  if(path==="/api/wallet"&&request.method==="GET"){const s=await webSession(request,env);if(!s)return apiJson({error:"unauthorized"},401);const r=await env.CREDOT_DB.prepare("SELECT id,from_discord_id,to_discord_id,amount,kind,reference,created_at FROM ledger WHERE from_discord_id=? OR to_discord_id=? ORDER BY created_at DESC LIMIT 20").bind(s.discord_id,s.discord_id).all();return apiJson({balance:s.balance,transactions:r.results||[]})}
  if(path==="/api/transfer"&&request.method==="POST"){const s=await webSession(request,env);if(!s)return apiJson({error:"unauthorized"},401);const b=await request.json(),to=String(b.recipient||""),amount=Number(b.amount),key=String(b.requestId||"");if(!/^\d{17,20}$/.test(to)||to===s.discord_id||!Number.isSafeInteger(amount)||amount<1||amount>1000000||!/^[a-zA-Z0-9_-]{16,80}$/.test(key))return apiJson({error:"invalid_input"},400);const rec=await env.CREDOT_DB.prepare("SELECT username FROM users WHERE discord_id=?").bind(to).first();if(!rec)return apiJson({error:"recipient_not_found"},404);const id=crypto.randomUUID();let r;try{r=await env.CREDOT_DB.batch([env.CREDOT_DB.prepare("UPDATE wallets SET balance=balance-?,updated_at=datetime('now') WHERE discord_id=? AND balance>=?").bind(amount,s.discord_id,amount),env.CREDOT_DB.prepare("INSERT INTO ledger(id,idempotency_key,from_discord_id,to_discord_id,amount,kind,reference) SELECT ?,?,?,?,?, 'transfer','web' WHERE changes()=1").bind(id,"web:"+s.discord_id+":"+key,s.discord_id,to,amount),env.CREDOT_DB.prepare("UPDATE wallets SET balance=balance+?,updated_at=datetime('now') WHERE discord_id=? AND EXISTS(SELECT 1 FROM ledger WHERE id=?)").bind(amount,to,id)])}catch{return apiJson({error:"transfer_conflict"},409)}if(!(r?.[1]?.meta?.changes>0))return apiJson({error:"insufficient_balance"},409);const nw=await env.CREDOT_DB.prepare("SELECT balance FROM wallets WHERE discord_id=?").bind(s.discord_id).first();return apiJson({ok:true,amount,recipient:rec.username,balance:nw.balance})}
  if(path==="/api/daily/claim"&&request.method==="POST"){const s=await webSession(request,env);if(!s)return apiJson({error:"unauthorized"},401);const day=new Date().toISOString().slice(0,10),id=crypto.randomUUID(),r=await env.CREDOT_DB.batch([env.CREDOT_DB.prepare("INSERT INTO daily_claims(discord_id,claim_date) VALUES(?,?) ON CONFLICT(discord_id,claim_date) DO NOTHING").bind(s.discord_id,day),env.CREDOT_DB.prepare("INSERT INTO ledger(id,idempotency_key,to_discord_id,amount,kind,reference) SELECT ?,?,?,100,'grant','daily' WHERE changes()=1").bind(id,"daily:"+s.discord_id+":"+day,s.discord_id),env.CREDOT_DB.prepare("UPDATE wallets SET balance=balance+100 WHERE discord_id=? AND EXISTS(SELECT 1 FROM ledger WHERE id=?)").bind(s.discord_id,id)]);if(!(r?.[1]?.meta?.changes>0))return apiJson({error:"already_claimed"},409);return apiJson({ok:true,reward:100})}

  if(path.startsWith("/api/")) return json({error:"Not found"},404);
  return new Response("CREDOT API is online.",{headers:{"Content-Type":"text/plain; charset=utf-8"}});
 }
};