export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const secret = process.env.DARAJA_CALLBACK_SECRET || "";
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!secret || req.query.key !== secret) return res.status(401).json({ error: "Unauthorized callback" });
  if (!serviceKey) return res.status(503).json({ error: "Payment callback database access is not configured." });

  try {
    const stk = req.body?.Body?.stkCallback;
    if (!stk?.CheckoutRequestID) return res.status(400).json({ error: "Invalid Safaricom callback." });
    const checkoutId = String(stk.CheckoutRequestID);
    const supabaseUrl = "https://vmubnpnhmfljpgehogai.supabase.co";
    const headers = { apikey: serviceKey, Authorization: "Bearer " + serviceKey, "Content-Type": "application/json" };
    const lookupUrl = supabaseUrl + "/rest/v1/website_orders?or=(payhero_reference.eq." + encodeURIComponent(checkoutId) +
      ",domain_payhero_reference.eq." + encodeURIComponent(checkoutId) +
      ")&select=id,quoted_amount,domain_quoted_amount,payhero_reference,domain_payhero_reference,payment_status,domain_payment_status,payment_phone,domain_payment_phone";
    const lookup = await fetch(lookupUrl, { headers });
    if (!lookup.ok) return res.status(502).json({ error: "Could not match Safaricom callback to an order." });
    const rows = await lookup.json();
    const order = rows[0];
    if (!order) return res.status(503).json({ error: "Payment reference not yet available; retry callback." });
    const isDomain = order.domain_payhero_reference === checkoutId;
    const expectedAmount = Number(isDomain ? order.domain_quoted_amount : order.quoted_amount);
    const paymentStatus = isDomain ? order.domain_payment_status : order.payment_status;
    const phoneExpected = String(isDomain ? order.domain_payment_phone || "" : order.payment_phone || "");
    async function autoApprove(receipt) {
      if (isDomain) return true;
      const q = new URLSearchParams({id:"eq."+order.id,payment_status:"eq.paid",payhero_reference:"eq."+checkoutId});
      const response = await fetch(supabaseUrl+"/rest/v1/website_orders?"+q,{method:"PATCH",headers:{...headers,Prefer:"return=representation"},body:JSON.stringify({status:"approved"})});
      if (!response.ok) return false;
      const updated = await response.json();
      return Array.isArray(updated) && updated.length===1;
    }
    const metadata = stk.CallbackMetadata?.Item || [];
    const value = name => metadata.find(item => item.Name === name)?.Value;
    const resultCode = Number(stk.ResultCode);
    if (resultCode === 0 && paymentStatus === "paid" && Number(value("Amount")) === expectedAmount && value("MpesaReceiptNumber")) {
      if (!(await autoApprove(String(value("MpesaReceiptNumber"))))) return res.status(503).json({error:"Payment recorded; approval needs retry."});
      return res.status(200).json({ ResultCode: 0, ResultDesc: "Already confirmed and approved" });
    }
    if (resultCode !== 0 && paymentStatus === "failed") return res.status(200).json({ ResultCode: 0, ResultDesc: "Already recorded" });

    if (resultCode !== 0) {
      if (paymentStatus === "pending") {
        const failed = await fetch(supabaseUrl + "/rest/v1/rpc/" + (isDomain ? "fail_payhero_domain_payment" : "fail_payhero_payment"), {
          method: "POST", headers,
          body: JSON.stringify({ p_secret: secret, p_order_id: order.id, p_external_reference: checkoutId })
        });
        if (!failed.ok) return res.status(409).json({ error: "Could not update failed payment status." });
      }
      return res.status(200).json({ ResultCode: 0, ResultDesc: "Callback received" });
    }

    const amount = Number(value("Amount"));
    const receipt = String(value("MpesaReceiptNumber") || "");
    const phone = String(value("PhoneNumber") || "");
    if (!Number.isSafeInteger(amount) || amount < 1 || !receipt || amount !== expectedAmount || paymentStatus !== "pending") {
      return res.status(409).json({ error: "Payment callback does not match a pending order." });
    }
    if (phoneExpected && phone && phoneExpected !== phone) {
      return res.status(409).json({ error: "The paying phone number does not match the pending request." });
    }

    const functionName = isDomain ? "confirm_payhero_domain_payment" : "confirm_payhero_payment";
    const body = isDomain
      ? { p_secret: secret, p_order_id: order.id, p_reference: checkoutId, p_external_reference: checkoutId, p_amount: amount, p_mpesa_reference: receipt }
      : { p_secret: secret, p_order_id: order.id, p_reference: checkoutId, p_external_reference: checkoutId, p_amount: amount, p_mpesa_reference: receipt };
    const confirm = await fetch(supabaseUrl + "/rest/v1/rpc/" + functionName, { method: "POST", headers, body: JSON.stringify(body) });
    if (!confirm.ok) return res.status(409).json({ error: "Safaricom payment could not be attached to the order." });
    if (!(await autoApprove(receipt))) return res.status(503).json({error:"Payment recorded; approval needs retry."});
    return res.status(200).json({ ResultCode: 0, ResultDesc: isDomain ? "Domain payment confirmed" : "Payment confirmed and approved" });
  } catch (error) {
    return res.status(500).json({ error: "Safaricom callback processing failed." });
  }
}