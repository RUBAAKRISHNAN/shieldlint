const express = require("express");
const helmet = require("helmet");
const { Router } = require("express");

const app = express();
const router = Router();
const admin = express.Router();

app.get("/early", (req, res) => res.send("before middleware"));
app.use(helmet());
app.use(express.json());
app.use("/admin", admin);
app.set("view engine", "ejs");
app.get("view engine");

app.post("/login", loginHandler);
router.get("/users/:id", async (req, res) => {
  const { id } = req.params;
  const q = req.query.q;
  const name = req.body.user.name.trim();
  const safe = Number(req.query.page);
  const sql = "SELECT * FROM users WHERE id = " + id;
  const tpl = `SELECT * FROM t WHERE q = '${q}'`;
  res.json({ id, q, name, safe, sql, tpl });
});
app
  .route("/items")
  .get((req, res) => res.send("list"))
  .post((req, res) => res.send("create"));

function loginHandler(req, res) {
  const { body } = req;
  const user = body.username;
  res.send(user);
}

app.use((err, req, res, next) => {
  res.status(500).send(err.stack);
});

module.exports = app;
