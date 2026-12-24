import {resolve4} from 'node:dns/promises';
import https from 'node:https';
const pagesIPs=new Set(['185.199.108.153','185.199.109.153','185.199.110.153','185.199.111.153']);
async function verifyCustom(host){
 const ips=await resolve4(host);
 if(!ips.length||!ips.every(ip=>pagesIPs.has(ip)))throw Error('Custom domain DNS is not pointing exclusively to GitHub Pages. Configure DNS and retry.');
 return new Promise((resolve,reject)=>{const req=https.request({hostname:host,port:443,path:'/',method:'GET',servername:host,timeout:8000,lookup:(name,opts,cb)=>cb(null,ips[0],4)},r=>{r.resume();resolve(r.statusCode>=200&&r.statusCode<300)});req.on('timeout',()=>req.destroy(Error('Website verification timed out')));req.on('error',reject);req.end();});
}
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
 let u;try{u=new URL(live)}catch{return res.status(400).json({error:'Enter a valid HTTPS website URL'})}
 const isPages=u.hostname==='rajulmoviehub-bot.github.io';
 const isCustom=/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(u.hostname)&&u.hostname!=='github.io'&&!u.hostname.endsWith('.localhost');
 if(u.protocol!=='https:'||u.port||u.username||u.password||u.search||u.hash||!(isPages&&/^\/[A-Za-z0-9_-][A-Za-z0-9._-]*\/?$/.test(u.pathname)||isCustom&&u.pathname==='/'))return res.status(400).json({error:'Use an HTTPS GitHub Pages project URL or a custom domain root URL.'});
 const orders=await db('website_orders',{id:'eq.'+id,website_type:'eq.Hosting subscription',payment_status:'eq.paid',select:'id,user_id'});
 if(!orders.length||!orders[0].user_id)return res.status(409).json({error:'Paid hosting order not found'});
 const existing=await db('hosting_activations',{order_id:'eq.'+id,select:'order_id'});
 if(existing.length)return res.status(409).json({error:'Hosting already activated; refresh to see it'});
 const addresses=await resolve4(u.hostname); if(!addresses.length)return res.status(400).json({error:'Website DNS not found'}); let ok=false;
 if(addresses.every(ip=>pagesIPs.has(ip))){ok=await verifyCustom(u.hostname);}else{return res.status(400).json({error:'Website URL must point to GitHub Pages hosting. Configure DNS first.'});}
 if(!ok)return res.status(400).json({error:'Website did not return a successful HTTPS response. Configure GitHub Pages and retry.'});
 const rows=await db('hosting_activations',{select:'order_id,live_url,status,activated_at'},{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({order_id:id,user_id:orders[0].user_id,live_url:u.href,domain:isCustom?u.hostname:null,status:'active'})});
 return res.status(200).json({record:rows[0]});
 }catch(e){return res.status(503).json({error:e.name==='TimeoutError'?'Website verification timed out':e.message||'Hosting service unavailable'});}
}