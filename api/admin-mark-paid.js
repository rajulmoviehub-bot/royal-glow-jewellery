export default async function handler(req,res){
 if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});
 const key=process.env.SUPABASE_SERVICE_ROLE_KEY,url=process.env.SUPABASE_URL||'https://vmubnpnhmfljpgehogai.supabase.co';
 if(!key||!url)return res.status(503).json({error:'Server configuration unavailable'});
 const token=(req.headers.authorization||'').replace(/^Bearer /,'');
 const u=await fetch(url+'/auth/v1/user',{headers:{apikey:key,Authorization:'Bearer '+token}});
 if(!u.ok)return res.status(401).json({error:'Sign in required'});
 const user=await u.json();if(user.app_metadata?.role!=='admin')return res.status(403).json({error:'Admin only'});
 const order_id=String(req.body?.order_id||'').trim(); const receipt=String(req.body?.receipt||'').trim().toUpperCase().replace(/[\\s-]/g,'');
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(order_id||'')||!/^[A-Z0-9]{10}$/i.test(receipt||''))return res.status(400).json({error:'Valid order ID and 10-character receipt required'});
 const headers={apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation'};
 const q=await fetch(url+'/rest/v1/website_orders?id=eq.'+order_id+'&select=id,payment_status',{headers});if(!q.ok){const e=await q.json().catch(()=>({}));return res.status(502).json({error:'Order lookup failed (Supabase '+q.status+'): '+(e.code||'unknown')+' '+(e.message||'Check server configuration')});}
 const rows=await q.json();if(!rows.length)return res.status(404).json({error:'Order not found'});
 if(rows[0].payment_status==='paid')return res.status(409).json({error:'Already paid'});
 // Receipt must be independently checked by the administrator before submission.
 const dup=await fetch(url+'/rest/v1/website_orders?payhero_reference=eq.'+encodeURIComponent(receipt)+'&select=id',{headers});if(!dup.ok){const e=await dup.json().catch(()=>({}));return res.status(502).json({error:'Receipt check failed (Supabase '+dup.status+'): '+(e.code||'unknown')+' '+(e.message||'Database configuration requires repair')});}if((await dup.json()).length)return res.status(409).json({error:'Receipt already recorded'});
 const w=await fetch(url+'/rest/v1/website_orders?id=eq.'+order_id+'&payment_status=neq.paid',{method:'PATCH',headers,body:JSON.stringify({payment_status:'paid',payhero_reference:receipt})});
 if(!w.ok){const e=await w.json().catch(()=>({}));return res.status(502).json({error:'Payment update failed (Supabase '+w.status+'): '+(e.code||'unknown')+' '+(e.message||'Database configuration requires repair')});}if(!(await w.json()).length)return res.status(409).json({error:'Order changed; refresh'});
 return res.status(200).json({message:'Marked paid manually after admin verification'});
}