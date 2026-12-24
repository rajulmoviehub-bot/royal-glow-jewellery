export default async function handler(req,res){
 if(req.method!=="GET")return res.status(405).json({error:"Method not allowed"});
 const token=(req.headers.authorization||"").replace(/^Bearer /,"");
 if(!token)return res.status(401).json({error:"Sign in to view hosting payments."});
 const url="https://xftlygsljcpuzypaxjdq.supabase.co",anon="sb_publishable_xuci1XO-c3iAV3IomsCIPA_k-fKOErN",key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 if(!key)return res.status(503).json({error:"Hosting status is not configured."});
 try{
  const auth=await fetch(url+"/auth/v1/user",{headers:{apikey:anon,Authorization:"Bearer "+token}});
  if(!auth.ok)return res.status(401).json({error:"Sign in again."});
  const user=await auth.json();
  const q=new URLSearchParams({user_id:"eq."+user.id,website_type:"eq.Hosting subscription",select:"id,package_name,quoted_amount,payment_status,created_at",order:"created_at.desc",limit:"20"});
  const r=await fetch(url+"/rest/v1/website_orders?"+q,{headers:{apikey:key,Authorization:"Bearer "+key}});
  if(!r.ok)return res.status(502).json({error:"Hosting payment history is temporarily unavailable."});
  return res.status(200).json({orders:await r.json()});
 }catch(e){return res.status(500).json({error:"Could not load hosting payment history."});}
}