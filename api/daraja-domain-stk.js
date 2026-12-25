export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (process.env.PAYMENT_TEST_MODE === "true") return res.status(503).json({ error: "TEST MODE: Real M-Pesa charges are disabled. No payment was sent." });
  const auth = req.headers.authorization || "";
  const accessToken = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!accessToken) return res.status(401).json({ error: "Please sign in again." });

  const url = "https://xftlygsljcpuzypaxjdq.supabase.co";
  const key = "sb_publishable_xuci1XO-c3iAV3IomsCIPA_k-fKOErN";
  const headers = { apikey: key, "Content-Type": "application/json", Authorization: "Bearer " + accessToken };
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
    const ur = await fetch(url + "/auth/v1/user", { headers });
    if (!ur.ok) return res.status(401).json({ error: "Session expired. Sign in again." });
    const user = await ur.json();
    const { order_id, phone } = req.body || {};
    if (!order_id) return res.status(400).json({ error: "Missing order reference." });
    let digits = String(phone || "").replace(/[\s()+-]/g, "");
    if (/^0[17]\d{8}$/.test(digits)) digits = "254" + digits.slice(1);
    if (!/^254[17]\d{8}$/.test(digits)) return res.status(400).json({ error: "Enter a valid Kenyan M-PESA number." });

    const or = await fetch(url + "/rest/v1/website_orders?id=eq." + encodeURIComponent(order_id) + "&select=id,user_id,domain_quoted_amount,domain_payment_status,customer_name", { headers });
    if (!or.ok) return res.status(400).json({ error: "Could not verify domain order." });
    const rows = await or.json(), order = rows[0];
    if (!order || order.user_id !== user.id) return res.status(404).json({ error: "Order not found." });
    const amount = Number(order.domain_quoted_amount);
    if (!Number.isSafeInteger(amount) || amount < 1) return res.status(400).json({ error: "Domain availability and a KSh quote must be confirmed by our team first." });
    if (order.domain_payment_status === "paid") return res.status(409).json({ error: "Domain is already marked paid." });
    if (order.domain_payment_status === "pending") return res.status(409).json({ error: "A domain payment is already pending. Check your phone first." });

    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(now).reduce((a, p) => (a[p.type] = p.value, a), {});
    const timestamp = parts.year + parts.month + parts.day + parts.hour + parts.minute + parts.second;
    const password = Buffer.from(String(businessShortCode) + passkey + timestamp).toString("base64");
    const tokenRes = await fetch("https://api.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials", { headers: { Authorization: "Basic " + Buffer.from(consumerKey + ":" + consumerSecret).toString("base64") } });
    const tokenData = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenData.access_token) return res.status(502).json({ error: "Safaricom authentication failed. Check Daraja credentials." });

    const callbackUrl = "https://rajul-web-design.vercel.app/api/daraja-callback?key=" + encodeURIComponent(callbackSecret);
    const stkRes = await fetch("https://api.safaricom.co.ke/mpesa/stkpush/v1/processrequest", {
      method: "POST",
      headers: { Authorization: "Bearer " + tokenData.access_token, "Content-Type": "application/json" },
      body: JSON.stringify({
        BusinessShortCode: businessShortCode, Password: password, Timestamp: timestamp,
        TransactionType: "CustomerBuyGoodsOnline", Amount: amount, PartyA: digits,
        PartyB: tillNumber, PhoneNumber: digits, CallBackURL: callbackUrl,
        AccountReference: "DOMAIN-" + order.id.slice(0, 8), TransactionDesc: "XTREME DIGITAL domain payment"
      })
    });
    const data = await stkRes.json().catch(() => ({}));
    if (!stkRes.ok || data.ResponseCode !== "0" || !data.CheckoutRequestID) return res.status(502).json({ error: data.errorMessage || data.ResponseDescription || "Safaricom could not start the domain STK Push." });

    const rr = await fetch(url + "/rest/v1/rpc/record_payhero_domain_pending", {
      method: "POST", headers,
      body: JSON.stringify({ p_order_id: order.id, p_reference: String(data.CheckoutRequestID), p_external_reference: String(data.CheckoutRequestID), p_amount: amount, p_phone: digits })
    });
    if (!rr.ok) return res.status(502).json({ error: "Safaricom accepted the prompt but the domain order could not be updated. Do not retry; contact support." });
    return res.status(200).json({ success: true, amount, message: "Safaricom M-PESA prompt sent. Enter your PIN to pay the domain separately." });
  } catch (error) {
    return res.status(500).json({ error: "Domain payment could not be started. Try again later." });
  }
}