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
  if(path.startsWith("/api/")) return json({error:"Not found"},404);
  return new Response("CREDOT API is online.",{headers:{"Content-Type":"text/plain; charset=utf-8"}});
 }
};