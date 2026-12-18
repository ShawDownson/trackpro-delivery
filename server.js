require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const rateLimit = require("express-rate-limit");
const nodemailer = require("nodemailer");
const twilio = require("twilio");
const path = require("path");
const crypto = require("crypto");

const required = ["DATABASE_URL", "SESSION_SECRET", "ADMIN_EMAIL", "ADMIN_PASSWORD_HASH"];
for (const key of required) {
  if (!process.env[key]) {
    console.error(`Missing required environment variable: ${key}`);
    process.exit(1);
  }
}
if (process.env.SESSION_SECRET.length < 32) {
  console.error("SESSION_SECRET must be at least 32 characters.");
  process.exit(1);
}

const app = express();
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes("localhost") ? false : { rejectUnauthorized: false }
});
const PORT = process.env.PORT || 3000;
const isSecure = process.env.COOKIE_SECURE === "true";

app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: {
  directives: {
    defaultSrc: ["'self'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    scriptSrc: ["'self'"],
    imgSrc: ["'self'", "data:"],
    connectSrc: ["'self'"],
    objectSrc: ["'none'"],
    upgradeInsecureRequests: isSecure ? [] : null
  }
}}));
app.use(express.json({ limit: "30kb" }));
app.use(express.urlencoded({ extended: false, limit: "10kb" }));
app.use(session({
  store: new PgSession({ pool, tableName: "user_sessions", createTableIfMissing: true }),
  name: "trackpro.sid",
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, secure: isSecure, sameSite: "strict", maxAge: 8 * 60 * 60 * 1000 }
}));
app.use(express.static(path.join(__dirname, "public")));

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: "draft-7", legacyHeaders: false });
const apiLimiter = rateLimit({ windowMs: 60 * 1000, limit: 100, standardHeaders: "draft-7", legacyHeaders: false });

function requireAdmin(req, res, next) {
  if (req.session && req.session.isAdmin) return next();
  return res.status(401).json({ error: "Please sign in as an administrator." });
}
function sameOrigin(req, res, next) {
  const origin = req.get("origin");
  if (origin && origin !== `${req.protocol}://${req.get("host")}`) {
    return res.status(403).json({ error: "Request origin rejected." });
  }
  next();
}
function clean(v, max = 240) {
  return String(v || "").trim().slice(0, max);
}
function makeTrackingNumber() {
  return "TP" + new Date().toISOString().slice(2,10).replace(/-/g,"") +
    crypto.randomBytes(4).toString("hex").toUpperCase();
}
function stageIndex(status) {
  return ["Order Created", "Picked Up", "In Transit", "Out for Delivery", "Delivered"].indexOf(status);
}
async function sendNotifications(shipment, eventText) {
  const results = [];
  const message = `TrackPro update for ${shipment.tracking_number}: ${eventText} Current status: ${shipment.status}. Track: ${process.env.BASE_URL || ""}`;
  if (shipment.email && process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
    try {
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_SECURE === "true",
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      });
      await transporter.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to: shipment.email, subject: `TrackPro shipment update — ${shipment.tracking_number}`,
        text: message
      });
      results.push("email");
    } catch (e) { console.error("Email notification failed:", e.message); }
  }
  if (shipment.phone && process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_PHONE_NUMBER) {
    try {
      const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
      await client.messages.create({ body: message, from: process.env.TWILIO_PHONE_NUMBER, to: shipment.phone });
      results.push("sms");
    } catch (e) { console.error("SMS notification failed:", e.message); }
  }
  if (shipment.whatsapp && process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_WHATSAPP_FROM) {
    try {
      const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
      const to = shipment.whatsapp.startsWith("whatsapp:") ? shipment.whatsapp : `whatsapp:${shipment.whatsapp}`;
      await client.messages.create({ body: message, from: process.env.TWILIO_WHATSAPP_FROM, to });
      results.push("whatsapp");
    } catch (e) { console.error("WhatsApp notification failed:", e.message); }
  }
  return results;
}

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS shipments (
      id BIGSERIAL PRIMARY KEY,
      tracking_number VARCHAR(40) UNIQUE NOT NULL,
      customer_name VARCHAR(160),
      email VARCHAR(254),
      phone VARCHAR(40),
      whatsapp VARCHAR(50),
      courier VARCHAR(120),
      status VARCHAR(40) NOT NULL DEFAULT 'Order Created',
      eta TIMESTAMPTZ,
      address TEXT,
      latest_note TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS shipment_events (
      id BIGSERIAL PRIMARY KEY,
      shipment_id BIGINT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
      status VARCHAR(40) NOT NULL,
      note TEXT,
      location VARCHAR(200),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS shipment_events_shipment_id_idx ON shipment_events(shipment_id);
  `);
}

app.get("/api/health", async (_req, res) => {
  try { await pool.query("SELECT 1"); res.json({ ok: true }); }
  catch { res.status(503).json({ ok: false }); }
});

app.post("/api/admin/login", loginLimiter, sameOrigin, async (req, res) => {
  const email = clean(req.body.email, 254).toLowerCase();
  const password = String(req.body.password || "");
  const validEmail = email === process.env.ADMIN_EMAIL.toLowerCase();
  const validPassword = await bcrypt.compare(password, process.env.ADMIN_PASSWORD_HASH);
  if (!validEmail || !validPassword) return res.status(401).json({ error: "Invalid email or password." });
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: "Could not start secure session." });
    req.session.isAdmin = true;
    req.session.adminEmail = email;
    res.json({ ok: true, email });
  });
});
app.post("/api/admin/logout", sameOrigin, requireAdmin, (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("trackpro.sid", { httpOnly: true, sameSite: "strict", secure: isSecure });
    res.json({ ok: true });
  });
});
app.get("/api/admin/me", requireAdmin, (req, res) => res.json({ ok: true, email: req.session.adminEmail }));

app.get("/api/track/:trackingNumber", apiLimiter, async (req, res) => {
  const code = clean(req.params.trackingNumber, 40).toUpperCase();
  const q = await pool.query("SELECT * FROM shipments WHERE tracking_number=$1", [code]);
  if (!q.rowCount) return res.status(404).json({ error: "No shipment found. Check your tracking number." });
  const shipment = q.rows[0];
  const events = await pool.query(
    "SELECT status,note,location,created_at FROM shipment_events WHERE shipment_id=$1 ORDER BY created_at ASC",
    [shipment.id]
  );
  res.json({ shipment: {
    tracking_number: shipment.tracking_number, customer_name: shipment.customer_name,
    courier: shipment.courier, status: shipment.status, eta: shipment.eta,
    address: shipment.address, latest_note: shipment.latest_note,
    updated_at: shipment.updated_at, events: events.rows
  }});
});

app.get("/api/admin/shipments", requireAdmin, async (_req, res) => {
  const q = await pool.query("SELECT id,tracking_number,customer_name,status,updated_at FROM shipments ORDER BY created_at DESC LIMIT 250");
  res.json({ shipments: q.rows });
});

app.post("/api/admin/shipments", sameOrigin, requireAdmin, async (req, res) => {
  const b = req.body || {};
  const allowed = ["Order Created","Picked Up","In Transit","Out for Delivery","Delivered","Delivery Exception"];
  const status = allowed.includes(b.status) ? b.status : "Order Created";
  const tracking = clean(b.tracking_number, 40).toUpperCase() || makeTrackingNumber();
  const fields = [
    clean(b.customer_name,160), clean(b.email,254), clean(b.phone,40), clean(b.whatsapp,50),
    clean(b.courier,120) || "TrackPro Express", status, b.eta || null,
    clean(b.address,500), clean(b.latest_note,1000) || "Shipment created."
  ];
  try {
    const q = await pool.query(
      `INSERT INTO shipments(tracking_number,customer_name,email,phone,whatsapp,courier,status,eta,address,latest_note)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`, [tracking,...fields]
    );
    const s = q.rows[0];
    await pool.query("INSERT INTO shipment_events(shipment_id,status,note,location) VALUES($1,$2,$3,$4)",
      [s.id,s.status,s.latest_note,s.address]);
    res.status(201).json({ shipment: s });
  } catch (e) {
    if (e.code === "23505") return res.status(409).json({ error: "That tracking number already exists." });
    console.error(e); res.status(500).json({ error: "Could not create shipment." });
  }
});

app.patch("/api/admin/shipments/:id", sameOrigin, requireAdmin, async (req, res) => {
  const b = req.body || {};
  const allowed = ["Order Created","Picked Up","In Transit","Out for Delivery","Delivered","Delivery Exception"];
  const status = allowed.includes(b.status) ? b.status : "In Transit";
  const note = clean(b.latest_note,1000);
  const location = clean(b.location,200);
  const q = await pool.query(
    `UPDATE shipments SET status=$1,latest_note=$2,eta=$3,address=$4,updated_at=NOW()
     WHERE id=$5 RETURNING *`, [status,note,b.eta || null,clean(b.address,500),req.params.id]
  );
  if (!q.rowCount) return res.status(404).json({ error: "Shipment not found." });
  const s = q.rows[0];
  await pool.query("INSERT INTO shipment_events(shipment_id,status,note,location) VALUES($1,$2,$3,$4)",
    [s.id,status,note,location || s.address]);
  const sent = await sendNotifications(s, note || `Your shipment status changed to ${status}.`);
  res.json({ shipment: s, notifications_sent: sent });
});

app.delete("/api/admin/shipments/:id", sameOrigin, requireAdmin, async (req, res) => {
  const q = await pool.query("DELETE FROM shipments WHERE id=$1", [req.params.id]);
  if (!q.rowCount) return res.status(404).json({ error: "Shipment not found." });
  res.json({ ok: true });
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
initDb().then(() => app.listen(PORT, () => console.log(`TrackPro running on port ${PORT}`)))
  .catch(err => { console.error("Database initialization failed:", err); process.exit(1); });
