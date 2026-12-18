const express = require("express");
const app = express();

app.get("/users", async (req, res) => {
  const rows = await db.query("SELECT * FROM users WHERE name = $1", [req.query.name]);
  const [more] = await db.execute("SELECT * FROM users WHERE id = ?", [req.params.id]);
  res.json({ rows, more });
});
