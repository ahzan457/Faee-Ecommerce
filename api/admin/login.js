const crypto = require("crypto");
function signToken(payload, secret) {
const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
const sig = crypto.createHmac("sha256", secret).update(data).digest("base64url");
return `${data}.${sig}`;
}
module.exports = async (req, res) => {
res.setHeader("Access-Control-Allow-Origin", "*");
res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
if (req.method === "OPTIONS") return res.status(200).end();
if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Method not allowed" });
let body = req.body;
if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
body = body || {};
const email = String(body.email || "").trim().toLowerCase();
const password = String(body.password || "");
const expectedEmail = String(process.env.ADMIN_EMAIL || "faeebyfathima@gmail.com").trim().toLowerCase();
const expectedPass = process.env.ADMIN_PASSWORD || "";
const secret = process.env.ADMIN_JWT_SECRET || process.env.JWT_SECRET || "faee-temp-secret-change-in-vercel";
if (!expectedPass) return res.status(500).json({ ok: false, error: "ADMIN_PASSWORD env not set in Vercel" });
if (email !== expectedEmail || password !== expectedPass) return res.status(401).json({ ok: false, error: "Invalid credentials" });
const token = signToken({ email, role: "admin", exp: Date.now() + 86400000 * 7 }, secret);
return res.status(200).json({ ok: true, role: "admin", token, user: { email, role: "admin" } });
};