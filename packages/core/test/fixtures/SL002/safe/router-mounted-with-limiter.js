const express = require("express");
const { authLimiter } = require("./middleware/limits");

const app = express();
const auth = express.Router();

auth.post("/login", (req, res) => res.send("ok"));
auth.post("/signup", (req, res) => res.send("ok"));

app.use("/auth", authLimiter, auth);
