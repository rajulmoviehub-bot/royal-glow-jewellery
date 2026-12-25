import { createHmac } from "node:crypto";
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (process.env.PAYMENT_TEST_MODE === "true") return res.status(503).json({ error: "TEST MODE: Real M-Pesa charges are disabled. No payment was sent." });
  const auth = req.headers.authorization || "";
  const accessToken = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!accessToken) return res.status(401).json({ error: "Please sign in before paying for hosting." });
  const SUPABASE_URL = "https://xftlygsljcpuzypaxjdq.supabase.co";
  const SUPABASE_ANON_KEY = "sb_publishable_xuci1XO-c3iAV3IomsCIPA_k-fKOErN";
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const consumerKey = process.env.DARAJA_CONSUMER_KEY || "";
  const consumerSecret = process.env.DARAJA_CONSUMER_SECRET || "";
  const passkey = process.env.DARAJA_PASSKEY || "";
  const businessShortCode = process.env.DARAJA_BUSINESS_SHORT_CODE || "";
  const tillNumber = process.env.DARAJA_TILL_NUMBER || "";
  const callbackSecret = process.env.DARAJA_CALLBACK_SECRET || "";
  if (!serviceKey) return res.status(503).json({ error: "Secure hosting-order database access is not configured. Add SUPABASE_SERVICE_ROLE_KEY in Vercel." });
  if (!consumerKey || !consumerSecret || !passkey || !businessShortCode || !tillNumber || !callbackSecret) return res.status(503).json({ error: "Safaricom Daraja production credentials are not fully configured in Vercel." });
  const plans = { basic:{name:"Basic Hosting",monthly:300,yearly:3000}, business:{name:"Business Hosting",monthly:600,yearly:6000}, advanced:{name:"Advanced Hosting",monthly:1200,yearly:12000} };
  try {
    const userRes = await fetch(SUPABASE_URL + "/auth/v1/user", { headers:{apikey:SUPABASE_ANON_KEY,Authorization:"Bearer "+accessToken} });
    if (!userRes.ok) return res.status(401).json({ error:"Your session has expired. Please sign in again." });
    const user = await userRes.json();
    const {plan,period,phone,website} = req.body || {};
    const selected = plans[String(plan || "")];
    if (!selected || !["monthly","yearly"].includes(period)) return res.status(400).json({error:"Choose a valid hosting plan and billing period."});
    const digits = String(phone || "").replace(/[\s()+-]/g,"");
    let normalizedPhone = digits;
    if (/^0[17]\d{8}$/.test(digits)) normalizedPhone = "254" + digits.slice(1);
    if (!/^254[17]\d{8}$/.test(normalizedPhone)) return res.status(400).json({error:"Enter a valid Kenyan M-Pesa number, e.g. 0712345678."});
    const amount = selected[period];
    const site = String(website || "").trim().slice(0,180);
    const row = {
      user_id:user.id, customer_name:user.user_metadata?.full_name || user.email,
      phone:normalizedPhone, email:user.email, business_name:site || "Hosting subscription",
      business_location:"", website_type:"Hosting subscription", website_name:site || selected.name,
      package_name:"Hosting — " + selected.name + " (" + period + ")",
      project_description:"Hosting subscription purchase. Plan: "+selected.name+". Billing: "+period+". Website/domain: "+(site || "To be provided after payment")+".",
      requested_features:"Hosting subscription payment. Domain registration is separate.",
      hosting_preference:selected.name+" "+period, payment_preference:"M-Pesa STK Push",
      quoted_amount:amount
    };
    const serviceHeaders={apikey:serviceKey,Authorization:"Bearer "+serviceKey,"Content-Type":"application/json",Prefer:"return=representation"};
    const create=await fetch(SUPABASE_URL+"/rest/v1/website_orders",{method:"POST",headers:serviceHeaders,body:JSON.stringify(row)});
    const created=await create.json().catch(()=>[]);
    if(!create.ok || !Array.isArray(created) || !created[0]?.id) return res.status(502).json({error:"Could not create the private hosting order. Check the website_orders schema and service-role configuration."});
    const order=created[0];
    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-GB",{timeZone:"Africa/Nairobi",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(now).reduce((a,p)=>(a[p.type]=p.value,a),{});
    const timestamp = parts.year+parts.month+parts.day+parts.hour+parts.minute+parts.second;
    const password = Buffer.from(String(businessShortCode)+passkey+timestamp).toString("base64");
    const tokenRes = await fetch("https://api.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials",{headers:{Authorization:"Basic "+Buffer.from(consumerKey+":"+consumerSecret).toString("base64")}});
    const tokenData = await tokenRes.json().catch(()=>({}));
    if (!tokenRes.ok || !tokenData.access_token) return res.status(502).json({error:"Safaricom authentication failed. Check the Daraja Consumer Key and Consumer Secret."});
    const attempt = Buffer.from(JSON.stringify({order:order.id,amount,phone:normalizedPhone,kind:"hosting"})).toString("base64url");
    const signature = createHmac("sha256",callbackSecret).update(attempt).digest("base64url");
    const callbackUrl = "https://rajul-web-design.vercel.app/api/daraja-callback?key="+encodeURIComponent(callbackSecret)+"&attempt="+encodeURIComponent(attempt)+"&sig="+encodeURIComponent(signature);
    const stkRes = await fetch("https://api.safaricom.co.ke/mpesa/stkpush/v1/processrequest",{method:"POST",headers:{Authorization:"Bearer "+tokenData.access_token,"Content-Type":"application/json"},body:JSON.stringify({BusinessShortCode:businessShortCode,Password:password,Timestamp:timestamp,TransactionType:"CustomerBuyGoodsOnline",Amount:amount,PartyA:normalizedPhone,PartyB:tillNumber,PhoneNumber:normalizedPhone,CallBackURL:callbackUrl,AccountReference:"HOST-"+String(order.id).slice(0,8),TransactionDesc:"XTREME DIGITAL hosting subscription"})});
    const stkData = await stkRes.json().catch(()=>({}));
    if (!stkRes.ok || stkData.ResponseCode !== "0" || !stkData.CheckoutRequestID) return res.status(502).json({error:stkData.errorMessage||stkData.ResponseDescription||"Safaricom could not start the hosting STK Push. Check the shortcode, Till linkage and production Passkey."});
    // Bind only if the callback has not already bound this checkout. Never overwrite paid state.
    const reference=String(stkData.CheckoutRequestID);
    const bindUrl=SUPABASE_URL+"/rest/v1/website_orders?id=eq."+encodeURIComponent(order.id)+"&payment_status=neq.paid&or=(payhero_reference.is.null,payhero_reference.eq."+encodeURIComponent(reference)+")";
    const recordRes=await fetch(bindUrl,{method:"PATCH",headers:serviceHeaders,body:JSON.stringify({payhero_reference:reference,payment_status:"pending",payment_phone:normalizedPhone})});
    const bound=await recordRes.json().catch(()=>[]);
    if(!recordRes.ok) return res.status(502).json({error:"Safaricom accepted the STK request, but payment tracking needs recovery. Do not pay again."});
    if(!Array.isArray(bound)||bound.length===0){
      const check=await fetch(SUPABASE_URL+"/rest/v1/website_orders?id=eq."+encodeURIComponent(order.id)+"&payhero_reference=eq."+encodeURIComponent(reference)+"&select=payment_status",{headers:serviceHeaders});
      const rows=await check.json().catch(()=>[]);
      if(!check.ok||rows.length!==1) return res.status(502).json({error:"Payment tracking is being reconciled. Do not pay again."});
    }
    return res.status(200).json({success:true,status:"PENDING",order_id:order.id,amount,message:"Safaricom M-Pesa prompt sent. Enter your M-Pesa PIN to complete your hosting payment."});
  } catch (error) { return res.status(500).json({error:"Hosting payment could not be started. Please try again later."}); }
}
