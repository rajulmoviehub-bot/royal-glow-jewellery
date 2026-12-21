export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const callbackSecret = process.env.PAYHERO_CALLBACK_SECRET || "";
  if (!callbackSecret || req.query.key !== callbackSecret) return res.status(401).json({ error: "Unauthorized callback" });

  try {
    const body = req.body || {};
    const details = body.response || {};
    if (body.status !== true) {
      const failedExternal = String(details.User_Reference || "");
      const failedMatch = failedExternal.match(/^RWD:([0-9a-f-]{36}):\d+$/i);
      if (!failedMatch) return res.status(200).json({ received: true, paid: false });
      const SUPABASE_URL = "https://xftlygsljcpuzypaxjdq.supabase.co";
      const SUPABASE_ANON_KEY = "sb_publishable_xuci1XO-c3iAV3IomsCIPA_k-fKOErN";
      const failedRes = await fetch(SUPABASE_URL + "/rest/v1/rpc/fail_payhero_payment", {
        method: "POST",
        headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ p_secret: callbackSecret, p_order_id: failedMatch[1], p_external_reference: failedExternal })
      });
      if (!failedRes.ok) return res.status(409).json({ error: "Could not mark failed payment" });
      return res.status(200).json({ received: true, paid: false });
    }

    const reference = String(details.Transaction_Reference || "");
    const externalReference = String(details.User_Reference || "");
    const receipt = String(details.MPESA_Reference || "");
    const amount = Number(details.Amount);
    const match = externalReference.match(/^RWD:([0-9a-f-]{36}):\d+$/i);
    if (!reference || !match || !Number.isSafeInteger(amount) || amount < 1) {
      return res.status(400).json({ error: "Invalid payment callback data" });
    }
    if (Number(details.channel_id) !== Number(process.env.PAYHERO_CHANNEL_ID)) {
      return res.status(400).json({ error: "Unexpected payment channel" });
    }

    const statusUrl = "https://backend.payhero.co.ke/api/v2/transaction-status?reference=" + encodeURIComponent(reference);
    const verifyRes = await fetch(statusUrl, {
      headers: { Authorization: "Basic " + process.env.PAYHERO_BASIC_AUTH_TOKEN }
    });
    if (!verifyRes.ok) return res.status(502).json({ error: "Could not verify payment with PayHero" });
    const verified = await verifyRes.json();
    if (String(verified.status).toUpperCase() !== "SUCCESS" ||
        String(verified.reference || "") !== reference ||
        String(verified.external_reference || "") !== externalReference ||
        Number(verified.amount) !== amount) {
      return res.status(400).json({ error: "PayHero transaction verification did not match" });
    }

    const SUPABASE_URL = "https://xftlygsljcpuzypaxjdq.supabase.co";
    const SUPABASE_ANON_KEY = "sb_publishable_xuci1XO-c3iAV3IomsCIPA_k-fKOErN";
    const updateRes = await fetch(SUPABASE_URL + "/rest/v1/rpc/" + (domainMatch ? "confirm_payhero_domain_payment" : "confirm_payhero_payment"), {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        p_secret: callbackSecret,
        p_order_id: (domainMatch || match)[1],
        p_reference: reference,
        p_external_reference: externalReference,
        p_amount: amount,
        p_mpesa_reference: receipt
      })
    });
    if (!updateRes.ok) return res.status(409).json({ error: "Verified payment could not be matched to the order" });
    return res.status(200).json({ received: true, paid: true, kind: domainMatch ? "domain" : "website" });
  } catch (error) {
    return res.status(500).json({ error: "Callback processing failed" });
  }
}
