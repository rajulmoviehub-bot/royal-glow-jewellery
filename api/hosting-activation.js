const url=process.env.SUPABASE_URL||'https://vmubnpnhmfljpgehogai.supabase.co';
const anon='sb_publishable_e2nUv2WnEyEvroA68ByXmw_55SajdIA';
export default async function handler(req,res){
 const key=process.env.SUPABASE_SERVICE_ROLE_KEY;if(!key)return res.status(503).json({error:'Server configuration unavailable'});
 const token=(req.headers.authorization||'').replace(/^Bearer /,'');
 const auth=await fetch(url+'/auth/v1/user',{headers:{apikey:anon,Authorization:'Bearer '+token}});
 if(!auth.ok)return res.status(401).json({error:'Sign in required'});const user=await auth.json();
 const h={apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'};
 if(req.method==='GET'){
 const admin=user.app_metadata?.role==='admin';
 const q=new URLSearchParams({select:'order_id,live_url,domain,status,activated_at',order:'activated_at.desc',...(admin?{}:{user_id:'eq.'+user.id})});
 const r=await fetch(url+'/rest/v1/hosting_activations?'+q,{headers:h});if(!r.ok)return res.status(503).json({error:'Hosting database unavailable. Run the setup migration.'});
 return res.json({records:await r.json()});}
 if(req.method!=='POST')return res.status(405).end();
 if(user.app_metadata?.role!=='admin')return res.status(403).json({error:'Admin only'});
 const id=String(req.body?.order_id||''),live=String(req.body?.live_url||''),domain=String(req.body?.domain||'').trim().toLowerCase();
 if(!/^[0-9a-f-]{36}$/i.test(id))return res.status(400).json({error:'Invalid order ID'});
 let u;try{u=new URL(live)}catch{return res.status(400).json({error:'Enter a valid live website URL'});}
 if(u.protocol!=='https:'||u.username||u.password||!((u.hostname==='rajulmoviehub-bot.github.io'&&u.pathname.startsWith('/'))||(domain&&u.hostname===domain&&/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(domain))))return res.status(400).json({error:'Use an HTTPS GitHub Pages URL or the verified custom domain'});
 const q=new URLSearchParams({id:'eq.'+id,website_type:'eq.Hosting subscription',payment_status:'eq.paid',select:'id,user_id'});
 const order=await fetch(url+'/rest/v1/website_orders?'+q,{headers:h});if(!order.ok)return res.status(502).json({error:'Order lookup failed'});const rows=await order.json();if(!rows.length)return res.status(409).json({error:'Paid hosting order not found'});
 const check=await fetch(u.href,{signal:AbortSignal.timeout(8000),redirect:'manual'});if(!check.ok)return res.status(400).json({error:'Website URL is not reachable. Publish it first.'});
 const w=await fetch(url+'/rest/v1/hosting_activations?on_conflict=order_id',{method:'POST',headers:{...h,Prefer:'resolution=merge-duplicates,return=representation'},body:JSON.stringify({order_id:id,user_id:rows[0].user_id,live_url:u.href,domain:domain||null,status:'active',activated_at:new Date().toISOString()})});if(!w.ok)return res.status(503).json({error:'Could not save activation. Run the setup migration.'});return res.json({record:(await w.json())[0]});
}