const express = require("express");
const { websec } = require("websec-kit");

const app = express();
const security = websec();
app.use(security);

// Only websec's global limit (100 requests / 15 min) covers this login.
app.post("/login", (req, res) => res.json({ ok: true }));
