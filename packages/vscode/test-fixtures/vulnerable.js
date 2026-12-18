const express = require("express");
const helmet = require("helmet");

const app = express();
app.use(express.json());

const JWT_SECRET = "s3cr3t-jwt-key-123";

app.post("/login", async (req, res) => {
  const rows = await db.query("SELECT * FROM users WHERE email = '" + req.body.email + "'");
  res.json({ ok: rows.length > 0, token: sign(rows[0], JWT_SECRET) });
});

app.use(helmet());
