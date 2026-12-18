// ShieldLint sample: open this file in the Extension Development Host (F5).
// Every block below has a security mistake. Hover the squiggles; try the lightbulb (Ctrl+.).
const express = require("express");
const rateLimit = require("express-rate-limit");

const app = express(); // SL001: no security headers middleware

app.use(express.json());

const JWT_SECRET = "s3cr3t-jwt-key-123"; // SL003: hard-coded secret

// SL002: login without a rate limiter
app.post("/login", async (req, res) => {
  // SL004: SQL injection
  const rows = await db.query("SELECT * FROM users WHERE email = '" + req.body.email + "'");
  res.json({ ok: rows.length > 0 });
});

app.get("/api/items", (req, res) => res.json([]));

app.use(rateLimit({ windowMs: 60_000, limit: 100 })); // SL010: registered after the routes

app.listen(3000);
