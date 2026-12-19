/** The code behind "Load an example": small, realistic and wrong in several ways. */
export const EXAMPLE = `const express = require("express");
const jwt = require("jsonwebtoken");

const app = express();
app.use(express.json());

const JWT_SECRET = "s3cr3t-jwt-key-123";

app.post("/login", async (req, res) => {
  const rows = await db.query("SELECT * FROM users WHERE email = '" + req.body.email + "'");
  if (!rows.length) return res.status(401).end();
  res.cookie("session", jwt.sign({ id: rows[0].id }, JWT_SECRET));
  res.json({ ok: true });
});

app.get("/files/:name", (req, res) => {
  res.sendFile("/srv/uploads/" + req.params.name);
});

app.use((err, req, res, next) => {
  res.status(500).send(err.stack);
});

app.listen(3000);
`;
