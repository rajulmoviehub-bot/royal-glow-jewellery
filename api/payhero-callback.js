export default async function handler(req,res){
 if(req.method!=="POST")return res.status(405).json({error:"Method not allowed"});
 const secret=process.env.PAYHERO_CALLBACK_SECRET||"";
 if(!secret||req.query.key!==secret)return res.status(401).json({error:"Unauthorized callback"});
 try{
  const body=req.body||{},d=body.response||{},external=String(d.User_Reference||"");
  const dm=external.match(/^RWD-DOMAIN:([0-9a-f-]{36}):\\d+$/i),wm=external.match(/^RWD:([0-9a-f-]{36}):\\d+$/i);
  const url="https://xftlygsljcpuzypaxjdq.supabase.co",key="sb_publishable_xuci1XO-c3iAV3IomsCIPA_k-fKOErN";
  if(body.status!==true){
   if(!dm&&!wm)return res.status(200).json({received:true,paid:false});
   const fn=dm?"fail_payhero_domain_payment":"fail_payhero_payment";
   const r=await fetch(url+"/rest/v1/rpc/"+fn,{method:"POST",headers:{apikey:key,"Content-Type":"application/json"},body:JSON.stringify({p_secret:secret,p_order_id:(dm||wm)[1],p_external_reference:external})});
   if(!r.ok)return res.status(409).json({error:"Could not mark failed payment"});
   return res.status(200).json({received:true,paid:false,kind:dm?"domain":"website"});
  }
  const reference=String(d.Transaction_Reference||""),receipt=String(d.MPESA_Reference||""),amount=Number(d.Amount);
  if(!reference||(!dm&&!wm)||!Number.isSafeInteger(amount)||amount<1)return res.status(400).json({error:"Invalid payment callback data"});
  if(Number(d.channel_id)!==Number(process.env.PAYHERO_CHANNEL_ID))return res.status(400).json({error:"Unexpected payment channel"});
  const vr=await fetch("https://backend.payhero.co.ke/api/v2/transaction-status?reference="+encodeURIComponent(reference),{headers:{Authorization:"Basic "+process.env.PAYHERO_BASIC_AUTH_TOKEN}});
  if(!vr.ok)return res.status(502).json({error:"Could not verify payment with PayHero"});
  const v=await vr.json();
  if(String(v.status).toUpperCase()!=="SUCCESS"||String(v.reference||"")!==reference||String(v.external_reference||"")!==external||Number(v.amount)!==amount)return res.status(400).json({error:"PayHero transaction verification did not match"});
  const fn=dm?"confirm_payhero_domain_payment":"confirm_payhero_payment";
  const r=await fetch(url+"/rest/v1/rpc/"+fn,{method:"POST",headers:{apikey:key,"Content-Type":"application/json"},body:JSON.stringify({p_secret:secret,p_order_id:(dm||wm)[1],p_reference:reference,p_external_reference:external,p_amount:amount,p_mpesa_reference:receipt})});
  if(!r.ok)return res.status(409).json({error:"Verified payment could not be matched to the order"});
  return res.status(200).json({received:true,paid:true,kind:dm?"domain":"website"});
 }catch(e){return res.status(500).json({error:"Callback processing failed"});}
}