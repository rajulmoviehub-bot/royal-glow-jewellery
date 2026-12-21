export default async function handler(req,res){
 if(req.method!=="POST")return res.status(405).json({error:"Method not allowed"});
 const auth=req.headers.authorization||"",token=auth.startsWith("Bearer ")?auth.slice(7):"";
 if(!token)return res.status(401).json({error:"Please sign in again."});
 const url="https://xftlygsljcpuzypaxjdq.supabase.co",key="sb_publishable_xuci1XO-c3iAV3IomsCIPA_k-fKOErN";
 const headers={apikey:key,"Content-Type":"application/json",Authorization:"Bearer "+token};
 try{
  const ur=await fetch(url+"/auth/v1/user",{headers});if(!ur.ok)return res.status(401).json({error:"Session expired. Sign in again."});
  const user=await ur.json(),{order_id,phone}=req.body||{};
  if(!order_id)return res.status(400).json({error:"Missing order reference."});
  let digits=String(phone||"").replace(/[\\s()+-]/g,"");if(/^0[17]\\d{8}$/.test(digits))digits="254"+digits.slice(1);
  if(!/^254[17]\\d{8}$/.test(digits))return res.status(400).json({error:"Enter a valid Kenyan M-Pesa number."});
  const or=await fetch(url+"/rest/v1/website_orders?id=eq."+encodeURIComponent(order_id)+"&select=id,user_id,domain_quoted_amount,domain_payment_status,domain_payhero_reference,customer_name",{headers});
  if(!or.ok)return res.status(400).json({error:"Could not verify domain order."});
  const rows=await or.json(),o=rows[0];if(!o||o.user_id!==user.id)return res.status(404).json({error:"Order not found."});
  const amount=Number(o.domain_quoted_amount);if(!Number.isSafeInteger(amount)||amount<1)return res.status(400).json({error:"Domain availability and a KSh quote must be confirmed by our team first."});
  if(o.domain_payment_status==="paid")return res.status(409).json({error:"Domain is already marked paid."});
  if(o.domain_payment_status==="pending"&&o.domain_payhero_reference)return res.status(409).json({error:"A domain payment is already pending. Check your phone first."});
  const external="RWD-DOMAIN:"+o.id+":"+Date.now(),secret=process.env.PAYHERO_CALLBACK_SECRET||"";
  const pr=await fetch("https://backend.payhero.co.ke/api/v2/payments",{method:"POST",headers:{Authorization:"Basic "+process.env.PAYHERO_BASIC_AUTH_TOKEN,"Content-Type":"application/json"},body:JSON.stringify({amount,phone_number:digits,channel_id:Number(process.env.PAYHERO_CHANNEL_ID),provider:"m-pesa",external_reference:external,customer_name:o.customer_name,callback_url:"https://rajul-web-design.vercel.app/api/payhero-callback?key="+encodeURIComponent(secret)})});
  const pd=await pr.json().catch(()=>({}));if(!pr.ok||!pd.success||!pd.reference)return res.status(502).json({error:pd.message||"PayHero could not start domain payment."});
  const rr=await fetch(url+"/rest/v1/rpc/record_payhero_domain_pending",{method:"POST",headers,body:JSON.stringify({p_order_id:o.id,p_reference:String(pd.reference),p_external_reference:external,p_amount:amount,p_phone:digits})});
  if(!rr.ok)return res.status(502).json({error:"Payment prompt was sent but could not be attached to the domain order. Do not retry; contact support."});
  return res.status(200).json({success:true,amount,message:"Domain M-Pesa prompt sent. Enter your PIN to pay the domain separately."});
 }catch(e){return res.status(500).json({error:"Domain payment could not be started. Try again later."});}
}