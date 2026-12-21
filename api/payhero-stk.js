export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const auth = req.headers.authorization || "";
  const accessToken = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!accessToken) return res.status(401).json({ error: "Please sign in again." });

  const SUPABASE_URL = "https://xftlygsljcpuzypaxjdq.supabase.co";
  const SUPABASE_ANON_KEY = "sb_publishable_xuci1XO-c3iAV3IomsCIPA_k-fKOErN";
  const jsonHeaders = { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" };
  if (!process.env.PAYHERO_BASIC_AUTH_TOKEN || !process.env.PAYHERO_CHANNEL_ID || !process.env.PAYHERO_CALLBACK_SECRET) {
    return res.status(503).json({ error: "M-Pesa payment setup is incomplete. Please contact XTREME DIGITAL while the payment configuration is completed." });
  }

  try {
    const userRes = await fetch(SUPABASE_URL + "/auth/v1/user", {
      headers: { ...jsonHeaders, Authorization: "Bearer " + accessToken }
    });
    if (!userRes.ok) return res.status(401).json({ error: "Your session has expired. Please sign in again." });
    const user = await userRes.json();

    const { order_id, phone } = req.body || {};
    if (!order_id || typeof order_id !== "string") return res.status(400).json({ error: "Missing order reference." });
    const digits = String(phone || "").replace(/[\s()+-]/g, "");
    let normalizedPhone = digits;
    if (/^0[17]\d{8}$/.test(digits)) normalizedPhone = "254" + digits.slice(1);
    if (!/^254[17]\d{8}$/.test(normalizedPhone)) return res.status(400).json({ error: "Enter a valid Kenyan M-Pesa number, e.g. 0712345678." });

    const orderUrl = SUPABASE_URL + "/rest/v1/website_orders?id=eq." + encodeURIComponent(order_id) + "&select=id,user_id,quoted_amount,payment_status,status,customer_name,phone,payhero_reference";
    const orderRes = await fetch(orderUrl, { headers: { ...jsonHeaders, Authorization: "Bearer " + accessToken } });
    if (!orderRes.ok) return res.status(400).json({ error: "Could not verify your order." });
    const orders = await orderRes.json();
    const order = orders[0];
    if (!order || order.user_id !== user.id) return res.status(404).json({ error: "Order not found." });
    if (!["approved", "accepted"].includes(String(order.status || "").toLowerCase())) return res.status(403).json({ error: "Your website order must be approved before payment can be made." });
    const amount = Math.round(Number(order.quoted_amount));
    if (!Number.isSafeInteger(amount) || amount < 1) return res.status(400).json({ error: "Your quotation is not ready yet. Please wait for the administrator to add the full amount." });
    if (order.payment_status === "paid") return res.status(409).json({ error: "This order is already marked as paid." });
    if (order.payment_status === "pending" && order.payhero_reference) return res.status(409).json({ error: "A payment request is already pending. Check your phone and wait for the result before trying again." });

    const externalReference = "RWD:" + order.id + ":" + Date.now();
    const callbackUrl = "https://rajul-web-design.vercel.app/api/payhero-callback?key=" + encodeURIComponent(process.env.PAYHERO_CALLBACK_SECRET || "");
    const payRes = await fetch("https://backend.payhero.co.ke/api/v2/payments", {
      method: "POST",
      headers: {
        Authorization: "Basic " + process.env.PAYHERO_BASIC_AUTH_TOKEN,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        amount,
        phone_number: normalizedPhone,
        channel_id: Number(process.env.PAYHERO_CHANNEL_ID),
        provider: "m-pesa",
        external_reference: externalReference,
        customer_name: order.customer_name,
        callback_url: callbackUrl
      })
    });
    const payData = await payRes.json().catch(() => ({}));
    if (!payRes.ok || !payData.success || !payData.reference) {
      return res.status(502).json({ error: payData.message || payData.error_message || "PayHero could not start the M-Pesa request. Please try again later." });
    }

    const recordRes = await fetch(SUPABASE_URL + "/rest/v1/rpc/record_payhero_pending", {
      method: "POST",
      headers: { ...jsonHeaders, Authorization: "Bearer " + accessToken },
      body: JSON.stringify({
        p_order_id: order.id,
        p_reference: String(payData.reference),
        p_external_reference: externalReference,
        p_amount: amount,
        p_phone: normalizedPhone
      })
    });
    if (!recordRes.ok) {
      return res.status(502).json({ error: "PayHero accepted the request, but we could not attach it to your order. Do not retry yet; contact support with order ID " + order.id + "." });
    }
    return res.status(200).json({ success: true, status: payData.status || "QUEUED", message: "M-Pesa payment prompt sent. Enter your M-Pesa PIN on your phone to complete the full payment.", amount });
  } catch (error) {
    return res.status(500).json({ error: "Payment could not be started. Please try again later." });
  }
}
