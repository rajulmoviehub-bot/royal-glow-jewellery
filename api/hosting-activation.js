import {resolve4} from 'node:dns/promises';
import https from 'node:https';
const vercelIPs=new Set(['76.76.21.21','76.76.21.22','216.198.79.1','64.29.17.1','76.76.21.123']);
const pagesIPs=new Set(['185.199.108.153','185.199.109.153','185.199.110.153','185.199.111.153']);
async function verifyCustom(host,ips){
 return new Promise((resolve,reject)=>{const req=https.request({hostname:host,port:443,path:'/',method:'GET',servername:host,timeout:8000,lookup:(name,opts,cb)=>cb(null,ips[0],4)},r=>{r.resume();resolve(r.statusCode>=200&&r.statusCode<300)});req.on('timeout',()=>req.destroy(Error('Website verification timed out')));req.on('error',reject);req.end();});
}
const base=process.env.SUPABASE_URL||'https://xftlygsljcpuzypaxjdq.supabase.co';
const anon='sb_publishable_xuci1XO-c3iAV3IomsCIPA_k-fKOErN';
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
 const subscriptions=await db('hosting_subscriptions',{select:'id,order_id,live_url,billing_interval,status,activated_at,current_period_start,current_period_end,auto_renew,last_payment_reference,last_payment_verified_at',...(admin?{}:{user_id:'eq.'+user.id}),order:'current_period_end.asc'});
 const orders=await db('website_orders',{select:'id,user_id,customer_name,email,website_name,package_name,hosting_preference,payment_status,quoted_amount,created_at',website_type:'eq.Hosting subscription',...(admin?{}:{user_id:'eq.'+user.id}),order:'created_at.desc',limit:admin?'200':'50'});
 return res.status(200).json({records,subscriptions,orders});}
 if(!admin)return res.status(403).json({error:'Admin only'});
 const id=String(req.body?.order_id||''),live=String(req.body?.live_url||'').trim();
 if(!validId(id))return res.status(400).json({error:'Invalid order ID'});
 let u;try{const clean=live.replace(/[\\u200B-\\u200D\\uFEFF`]/g,'').trim();u=new URL(/^[a-z0-9.-]+\.[a-z]{2,63}\/?$/i.test(clean)?'https://'+clean:clean)}catch{return res.status(400).json({error:'Enter a full HTTPS URL, for example https://www.zafarabinarycademy.top/'})}
 const isPages=u.hostname==='rajulmoviehub-bot.github.io';
 const isCustom=/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(u.hostname)&&u.hostname!=='github.io'&&!u.hostname.endsWith('.localhost');
 if(u.protocol!=='https:'||u.port||u.username||u.password||u.search||u.hash||!(isPages&&/^\/[A-Za-z0-9_-][A-Za-z0-9._-]*\/?$/.test(u.pathname)||isCustom&&u.pathname==='/'))return res.status(400).json({error:'Use an HTTPS GitHub Pages project URL or a custom domain root URL.'});
 const orders=await db('website_orders',{id:'eq.'+id,website_type:'eq.Hosting subscription',payment_status:'eq.paid',select:'id,user_id,hosting_preference,payhero_reference,payment_status'});
 if(!orders.length||!orders[0].user_id)return res.status(409).json({error:'Paid hosting order not found'});
 const existing=await db('hosting_activations',{order_id:'eq.'+id,select:'order_id'});
 if(existing.length)return res.status(409).json({error:'Hosting already activated; refresh to see it'});
 const addresses=await resolve4(u.hostname); if(!addresses.length)return res.status(400).json({error:'Website DNS not found'}); let ok=false;
 const publicIP=ip=>{const p=ip.split('.').map(Number);return p.length===4&&p.every(n=>Number.isInteger(n)&&n>=0&&n<=255)&&p[0]!==0&&p[0]!==10&&p[0]!==127&&p[0]<224&&!(p[0]===100&&p[1]>=64&&p[1]<=127)&&!(p[0]===169&&p[1]===254)&&!(p[0]===172&&p[1]>=16&&p[1]<=31)&&!(p[0]===192&&p[1]===168)&&!(p[0]===198&&(p[1]===18||p[1]===19));};
 if(!addresses.every(publicIP))return res.status(400).json({error:'Website must resolve to a public address.'});
 ok=await verifyCustom(u.hostname,addresses);
 if(!ok)return res.status(400).json({error:'Website did not return a successful HTTPS response. Check the published website and retry.'});
 const preference=String(orders[0].hosting_preference||'').toLowerCase();
 const interval=/\byearly\b/.test(preference)?'yearly':/\bmonthly\b/.test(preference)?'monthly':null;
 if(!interval)return res.status(409).json({error:'The paid hosting order has no valid monthly or yearly billing period. Update its hosting plan before activation.'});
 const existingSubscription=await db('hosting_subscriptions',{order_id:'eq.'+id,select:'id,live_url,billing_interval,status,current_period_end'});
 let subscription=existingSubscription[0]||null;
 if(subscription&&subscription.live_url!==u.href)return res.status(409).json({error:'A subscription already exists for this order with a different website URL. Contact support before changing it.'});
 if(!subscription){
  const start=new Date(),end=new Date(start);
  if(interval==='yearly')end.setUTCFullYear(end.getUTCFullYear()+1);else end.setUTCMonth(end.getUTCMonth()+1);
  const created=await db('hosting_subscriptions',{select:'id,order_id,live_url,billing_interval,status,activated_at,current_period_start,current_period_end,auto_renew,last_payment_reference,last_payment_verified_at'},{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({order_id:id,user_id:orders[0].user_id,live_url:u.href,billing_interval:interval,status:'active',activated_at:start.toISOString(),current_period_start:start.toISOString(),current_period_end:end.toISOString(),auto_renew:false,last_payment_reference:orders[0].payhero_reference||null,last_payment_verified_at:start.toISOString()})});
  subscription=created[0];
 }
 const rows=await db('hosting_activations',{select:'order_id,live_url,status,activated_at'},{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({order_id:id,user_id:orders[0].user_id,live_url:u.href,domain:isCustom?u.hostname:null,status:'active'})});
 return res.status(200).json({record:rows[0],subscription});
 }catch(e){return res.status(503).json({error:e.name==='TimeoutError'?'Website verification timed out':e.message||'Hosting service unavailable'});}
}