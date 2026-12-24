const base=process.env.SUPABASE_URL||'https://vmubnpnhmfljpgehogai.supabase.co';
const anon='sb_publishable_e2nUv2WnEyEvroA68ByXmw_55SajdIA';
const validId=x=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(!['GET','POST'].includes(req.method))return res.status(405).json({error:'Method not allowed'});
 const key=process.env.SUPABASE_SERVICE_ROLE_KEY;if(!key)return res.status(503).json({error:'Hosting server configuration unavailable'});
 const token=(req.headers.authorization||'').replace(/^Bearer /,'');if(!token)return res.status(401).json({error:'Sign in required'});
 try{
 const auth=await fetch(base+'/auth/v1/user',{headers:{apikey:anon,Authorization:'Bearer '+token}});
 if(!auth.ok)return res.status(401).json({error:'Sign in required'});
 const user=await auth.json(),admin=user.app_metadata?.role==='admin';
 const h={apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'};
 const db=async(table,params,opts={})=>{const r=await fetch(base+'/rest/v1/'+table+'?'+new URLSearchParams(params),{...opts,headers:{...h,...opts.headers}});if(!r.ok){const e=await r.json().catch(()=>({}));throw Error('Database '+r.status+': '+(e.code||'unknown')+' '+(e.message||'unavailable'));}return r.json();};
 if(req.method==='GET'){
 const records=await db('hosting_activations',{select:'order_id,live_url,domain,status,activated_at',...(admin?{}:{user_id:'eq.'+user.id})});
 const orders=admin?await db('website_orders',{select:'id,website_name,package_name,payment_status',website_type:'eq.Hosting subscription',order:'created_at.desc',limit:'100'}):[];
 return res.status(200).json({records,orders});}
 if(!admin)return res.status(403).json({error:'Admin only'});
 const id=String(req.body?.order_id||''),live=String(req.body?.live_url||'').trim();
 if(!validId(id))return res.status(400).json({error:'Invalid order ID'});
 let u;try{u=new URL(live)}catch{return res.status(400).json({error:'Enter a valid HTTPS GitHub Pages URL'})}
 if(u.protocol!=='https:'||u.hostname!=='rajulmoviehub-bot.github.io'||u.port||u.username||u.password||!/^\/[A-Za-z0-9_-][A-Za-z0-9._-]*\/?$/.test(u.pathname)||u.search||u.hash)return res.status(400).json({error:'Use your published GitHub Pages project URL, e.g. https://rajulmoviehub-bot.github.io/customer-site/. Custom domains are not yet supported.'});
 const orders=await db('website_orders',{id:'eq.'+id,website_type:'eq.Hosting subscription',payment_status:'eq.paid',select:'id,user_id'});
 if(!orders.length||!orders[0].user_id)return res.status(409).json({error:'Paid hosting order not found'});
 const existing=await db('hosting_activations',{order_id:'eq.'+id,select:'order_id'});
 if(existing.length)return res.status(409).json({error:'Hosting already activated; refresh to see it'});
 const check=await fetch(u.href,{redirect:'manual',signal:AbortSignal.timeout(8000)});if(!check.ok)return res.status(400).json({error:'Published website returned HTTP '+check.status+'. Publish and verify it first.'});
 const rows=await db('hosting_activations',{select:'order_id,live_url,status,activated_at'},{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({order_id:id,user_id:orders[0].user_id,live_url:u.href,domain:null,status:'active'})});
 return res.status(200).json({record:rows[0]});
 }catch(e){return res.status(503).json({error:e.name==='TimeoutError'?'Website verification timed out':e.message||'Hosting service unavailable'});}
}