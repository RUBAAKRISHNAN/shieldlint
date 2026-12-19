const express = require("express");
const rateLimit = require("express-rate-limit");
const helmet = require("helmet");

const app = express();
app.use(helmet());
app.use(express.json({ limit: "100kb" }));

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5 });
const JWT_SECRET = process.env.JWT_SECRET;

app.post("/login", loginLimiter, async (req, res) => {
  const rows = await db.query("SELECT * FROM users WHERE email = $1", [req.body.email]);
  res.json({ ok: rows.length > 0, token: sign(rows[0], JWT_SECRET) });
});
