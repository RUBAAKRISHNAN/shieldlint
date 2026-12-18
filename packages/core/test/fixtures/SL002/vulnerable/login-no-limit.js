const express = require("express");
const helmet = require("helmet");

const app = express();
app.use(helmet());
app.use(express.json());

app.post("/login", async (req, res) => {
  const user = await users.check(req.body.email, req.body.password);
  res.json({ ok: !!user });
});
