const crypto = require("crypto");

function verifyToken(req) {
const auth = req.headers.authorization || "";
const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
if (!token || !token.includes(".")) return false;
const [data, sig] = token.split(".");
const secret = process.env.ADMIN_JWT_SECRET || process.env.JWT_SECRET || "faee-temp-secret-change-in-vercel";
const expected = crypto.createHmac("sha256", secret).update(data).digest("base64url");
try {
const a = Buffer.from(sig);
const b = Buffer.from(expected);
if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
const payload = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
return payload && payload.role === "admin" && (!payload.exp || Date.now() < payload.exp);
} catch {
return false;
}
}

module.exports = async (req, res) => {
res.setHeader("Access-Control-Allow-Origin", "*");
res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
if (req.method === "OPTIONS") return res.status(200).end();

const rawSlug = req.query.slug;
const slug = Array.isArray(rawSlug) ? rawSlug.join("/").toLowerCase() : String(rawSlug || "").toLowerCase();

if (slug === "health" || slug === "status" || slug === "ping") {
return res.status(200).json({ ok: true, status: "online", online: true, backend: "vercel-storefront" });
}

// Admin read/write routes (token இருந்தால் அனுமதி; இல்லையென்றால் 401க்கு பதில் UI offline ஆகாமல் இருக்க 200 empty state)
const authed = verifyToken(req);
const now = new Date().toISOString();

if (slug.includes("order")) {
return res.status(200).json({ ok: true, authenticated: authed, orders: [], items: [], total: 0, updatedAt: now });
}
if (slug.includes("customer")) {
return res.status(200).json({ ok: true, authenticated: authed, customers: [], items: [], total: 0, updatedAt: now });
}
if (slug.includes("catalog") || slug.includes("product")) {
return res.status(200).json({ ok: true, authenticated: authed, products: [], catalog: [], items: [], total: 0, updatedAt: now });
}
if (slug.includes("summary") || slug.includes("monthly") || slug.includes("report")) {
return res.status(200).json({
  ok: true,
  authenticated: authed,
  monthlySummary: { revenue: 0, orders: 0, customers: 0, averageOrderValue: 0 },
  summary: { revenue: 0, ordersCount: 0, customersCount: 0, productsCount: 0 },
  series: [],
  updatedAt: now
});
}

return res.status(200).json({
ok: true,
authenticated: authed,
route: slug || "overview",
online: true,
status: "online",
orders: [],
customers: [],
products: [],
catalog: [],
summary: { revenue: 0, ordersCount: 0, customersCount: 0, productsCount: 0 },
monthlySummary: { revenue: 0, orders: 0, customers: 0, averageOrderValue: 0 }
});
};