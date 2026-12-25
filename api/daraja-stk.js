export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (process.env.PAYMENT_TEST_MODE === "true") return res.status(503).json({ error: "TEST MODE: Real M-Pesa charges are disabled. No payment was sent." });
  const auth = req.headers.authorization || "";
  const accessToken = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!accessToken) return res.status(401).json({ error: "Please sign in again." });

  const SUPABASE_URL = "https://xftlygsljcpuzypaxjdq.supabase.co";
  const SUPABASE_ANON_KEY = "sb_publishable_xuci1XO-c3iAV3IomsCIPA_k-fKOErN";
  const headers = { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" };
  const consumerKey = process.env.DARAJA_CONSUMER_KEY || "";
  const consumerSecret = process.env.DARAJA_CONSUMER_SECRET || "";
  const passkey = process.env.DARAJA_PASSKEY || "";
  const businessShortCode = process.env.DARAJA_BUSINESS_SHORT_CODE || "";
  const tillNumber = process.env.DARAJA_TILL_NUMBER || "";
  const callbackSecret = process.env.DARAJA_CALLBACK_SECRET || "";
  if (!consumerKey || !consumerSecret || !passkey || !businessShortCode || !tillNumber || !callbackSecret) {
    return res.status(503).json({ error: "Safaricom Daraja production credentials are not fully configured yet." });
  }

  try {
    const userRes = await fetch(SUPABASE_URL + "/auth/v1/user", {
      headers: { ...headers, Authorization: "Bearer " + accessToken }
    });
    if (!userRes.ok) return res.status(401).json({ error: "Your session has expired. Please sign in again." });
    const user = await userRes.json();
    const { order_id, phone } = req.body || {};
    if (!order_id || typeof order_id !== "string") return res.status(400).json({ error: "Missing order reference." });

    const digits = String(phone || "").replace(/[\s()+-]/g, "");
    let normalizedPhone = digits;
    if (/^0[17]\d{8}$/.test(digits)) normalizedPhone = "254" + digits.slice(1);
    if (!/^254[17]\d{8}$/.test(normalizedPhone)) return res.status(400).json({ error: "Enter a valid Kenyan M-PESA number, e.g. 0712345678." });

    const orderUrl = SUPABASE_URL + "/rest/v1/website_orders?id=eq." + encodeURIComponent(order_id) + "&select=id,user_id,quoted_amount,payment_status,status,customer_name,package_name,requested_features";
    const orderRes = await fetch(orderUrl, { headers: { ...headers, Authorization: "Bearer " + accessToken } });
    if (!orderRes.ok) return res.status(400).json({ error: "Could not verify your order." });
    const rows = await orderRes.json();
    const order = rows[0];
    if (!order || order.user_id !== user.id) return res.status(404).json({ error: "Order not found." });
    if (!["approved", "accepted"].includes(String(order.status || "").toLowerCase())) return res.status(403).json({ error: "Your website order must be approved before payment can be made." });
    let amount = Math.round(Number(order.quoted_amount));
    if (!Number.isSafeInteger(amount) || amount < 1) {
      const details = String(order.requested_features || "");
      const savedTotal = details.match(/Auto-calculated package \+ fixed add-ons:\s*KSh\s*([\d,]+)/i);
      if (savedTotal) amount = Number(savedTotal[1].replace(/,/g, ""));
      if (!Number.isSafeInteger(amount) || amount < 1) {
        const name = String(order.package_name || "");
        amount = name.startsWith("Premium Website") ? 12500 :
          name.startsWith("Online Shop") ? 7000 :
          name.startsWith("Business Website") ? 4000 :
          name.startsWith("Basic Website") ? 2000 : 0;
      }
      if (!Number.isSafeInteger(amount) || amount < 1) return res.status(400).json({ error: "This order has no valid automatic total. Please contact support before paying." });
      const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
      if (!serviceKey) return res.status(503).json({ error: "Payment total needs to be synchronized. The secure database key is not configured." });
      const sync = await fetch(SUPABASE_URL + "/rest/v1/website_orders?id=eq." + encodeURIComponent(order.id), {
        method: "PATCH",
        headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({ quoted_amount: amount, updated_at: new Date().toISOString() })
      });
      if (!sync.ok) return res.status(502).json({ error: "Could not synchronize the approved total. No payment prompt was sent." });
    }
    if (order.payment_status === "paid") return res.status(409).json({ error: "This order is already marked as paid." });
    if (order.payment_status === "pending") return res.status(409).json({ error: "A payment request is already pending. Check your phone and wait for the result before trying again." });

    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
    }).formatToParts(now).reduce((a, p) => (a[p.type] = p.value, a), {});
    const timestamp = parts.year + parts.month + parts.day + parts.hour + parts.minute + parts.second;
    const password = Buffer.from(String(businessShortCode) + passkey + timestamp).toString("base64");
    const tokenRes = await fetch("https://api.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials", {
      headers: { Authorization: "Basic " + Buffer.from(consumerKey + ":" + consumerSecret).toString("base64") }
    });
    const tokenData = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenData.access_token) return res.status(502).json({ error: "Safaricom authentication failed. Check the Daraja Consumer Key and Consumer Secret." });

    const callbackUrl = "https://rajul-web-design.vercel.app/api/daraja-callback?key=" + encodeURIComponent(callbackSecret);
    const stkRes = await fetch("https://api.safaricom.co.ke/mpesa/stkpush/v1/processrequest", {
      method: "POST",
      headers: { Authorization: "Bearer " + tokenData.access_token, "Content-Type": "application/json" },
      body: JSON.stringify({
        BusinessShortCode: businessShortCode,
        Password: password,
        Timestamp: timestamp,
        TransactionType: "CustomerBuyGoodsOnline",
        Amount: amount,
        PartyA: normalizedPhone,
        PartyB: tillNumber,
        PhoneNumber: normalizedPhone,
        CallBackURL: callbackUrl,
        AccountReference: "XTREME-" + order.id.slice(0, 8),
        TransactionDesc: "XTREME DIGITAL website order"
      })
    });
    const stkData = await stkRes.json().catch(() => ({}));
    if (!stkRes.ok || stkData.ResponseCode !== "0" || !stkData.CheckoutRequestID) {
      return res.status(502).json({ error: stkData.errorMessage || stkData.ResponseDescription || "Safaricom could not start the STK Push. Confirm the shortcode, Till linkage and production Passkey." });
    }

    const recordRes = await fetch(SUPABASE_URL + "/rest/v1/rpc/record_payhero_pending", {
      method: "POST",
      headers: { ...headers, Authorization: "Bearer " + accessToken },
      body: JSON.stringify({
        p_order_id: order.id,
        p_reference: String(stkData.CheckoutRequestID),
        p_external_reference: String(stkData.CheckoutRequestID),
        p_amount: amount,
        p_phone: normalizedPhone
      })
    });
    if (!recordRes.ok) return res.status(502).json({ error: "Safaricom accepted the STK request, but the order could not be updated. Do not retry yet; contact support with order ID " + order.id + "." });
    return res.status(200).json({
      success: true, status: "PENDING", amount,
      message: "Safaricom M-PESA prompt sent. Enter your M-PESA PIN on your phone to complete payment."
    });
  } catch (error) {
    return res.status(500).json({ error: "Payment could not be started. Please try again later." });
  }
}