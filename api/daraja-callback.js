export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const secret = process.env.DARAJA_CALLBACK_SECRET || process.env.PAYHERO_CALLBACK_SECRET || "";
  if (!secret || req.query.key !== secret) return res.status(401).json({ error: "Unauthorized callback" });

  try {
    const callback = req.body?.Body?.stkCallback;
    if (!callback?.CheckoutRequestID) return res.status(400).json({ error: "Invalid Safaricom callback." });
    const checkoutId = String(callback.CheckoutRequestID);
    const supabaseUrl = "https://xftlygsljcpuzypaxjdq.supabase.co";
    const anonKey = "sb_publishable_xuci1XO-c3iAV3IomsCIPA_k-fKOErN";
    const headers = { apikey: anonKey, "Content-Type": "application/json" };
    const metadata = callback.CallbackMetadata?.Item || [];
    const value = name => metadata.find(item => item.Name === name)?.Value;
    const amount = Number(value("Amount"));
    const receipt = String(value("MpesaReceiptNumber") || "");
    const resultCode = Number(callback.ResultCode);

    if (resultCode !== 0) {
      const results = await Promise.all([
        fetch(supabaseUrl + "/rest/v1/rpc/fail_payhero_payment", {
          method: "POST", headers,
          body: JSON.stringify({ p_secret: secret, p_order_id: "00000000-0000-0000-0000-000000000000", p_external_reference: checkoutId })
        }).catch(() => null),
        fetch(supabaseUrl + "/rest/v1/rpc/fail_payhero_domain_payment", {
          method: "POST", headers,
          body: JSON.stringify({ p_secret: secret, p_order_id: "00000000-0000-0000-0000-000000000000", p_external_reference: checkoutId })
        }).catch(() => null)
      ]);
      // Resolve the order by the stored CheckoutRequestID through a narrow server-side lookup.
      const lookup = await fetch(supabaseUrl + "/rest/v1/website_orders?or=(payhero_reference.eq." + encodeURIComponent(checkoutId) + ",domain_payhero_reference.eq." + encodeURIComponent(checkoutId) + ")&select=id,payhero_reference,domain_payhero_reference", { headers });
      if (lookup.ok) {
        const rows = await lookup.json();
        const order = rows[0];
        if (order) {
          const domain = order.domain_payhero_reference === checkoutId;
          await fetch(supabaseUrl + "/rest/v1/rpc/" + (domain ? "fail_payhero_domain_payment" : "fail_payhero_payment"), {
            method: "POST", headers,
            body: JSON.stringify({ p_secret: secret, p_order_id: order.id, p_external_reference: checkoutId })
          });
        }
      }
      return res.status(200).json({ ResultCode: 0, ResultDesc: "Callback received" });
    }

    if (!Number.isSafeInteger(amount) || amount < 1 || !receipt) return res.status(400).json({ error: "Incomplete successful payment callback." });
    // Read only the order that has this exact pending CheckoutRequestID; the callback ID is unguessable.
    const lookup = await fetch(supabaseUrl + "/rest/v1/website_orders?or=(payhero_reference.eq." + encodeURIComponent(checkoutId) + ",domain_payhero_reference.eq." + encodeURIComponent(checkoutId) + ")&select=id,quoted_amount,domain_quoted_amount,payhero_reference,domain_payhero_reference,payment_status,domain_payment_status", { headers });
    if (!lookup.ok) return res.status(502).json({ error: "Could not match callback to an order." });
    const rows = await lookup.json();
    const order = rows[0];
    if (!order) return res.status(404).json({ error: "No pending order matches this Safaricom callback." });
    const isDomain = order.domain_payhero_reference === checkoutId;
    const expectedAmount = Number(isDomain ? order.domain_quoted_amount : order.quoted_amount);
    const pending = isDomain ? order.domain_payment_status === "pending" : order.payment_status === "pending";
    if (!pending || expectedAmount !== amount) return res.status(409).json({ error: "Payment callback does not match a pending quotation." });

    const functionName = isDomain ? "confirm_payhero_domain_payment" : "confirm_payhero_payment";
    const body = isDomain
      ? { p_secret: secret, p_order_id: order.id, p_reference: checkoutId, p_external_reference: checkoutId, p_amount: amount }
      : { p_secret: secret, p_order_id: order.id, p_reference: checkoutId, p_external_reference: checkoutId, p_amount: amount, p_mpesa_reference: receipt };
    const confirm = await fetch(supabaseUrl + "/rest/v1/rpc/" + functionName, { method: "POST", headers, body: JSON.stringify(body) });
    if (!confirm.ok) return res.status(409).json({ error: "Safaricom payment could not be attached to the order." });
    return res.status(200).json({ ResultCode: 0, ResultDesc: "Payment confirmed" });
  } catch (error) {
    return res.status(500).json({ error: "Safaricom callback processing failed." });
  }
}