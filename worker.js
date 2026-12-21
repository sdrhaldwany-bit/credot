const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type,Authorization", "Content-Type": "application/json; charset=utf-8" };
const json = (data, status=200) => new Response(JSON.stringify(data), {status,headers:cors});
export default {
 async fetch(request, env) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null,{status:204,headers:cors});
  if (url.pathname === "/api/health" && request.method === "GET") {
   try { const row = await env.CREDOT_DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='wallets'").first(); return json({ok:true,service:"CREDOT API",database:!!row,currency:"CR",mode:"setup",note:"Discord OAuth is not configured yet"}); }
   catch(e) { return json({ok:false,error:"Database unavailable"},503); }
  }
  if (url.pathname.startsWith("/api/")) return json({error:"Authentication and Discord OAuth setup are required before wallet operations are enabled."},503);
  return new Response("CREDOT API is online.",{headers:{"content-type":"text/plain; charset=utf-8"}});
 }
};