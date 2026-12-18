const express = require("express");
const rateLimit = require("express-rate-limit");

const app = express();
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5 });

app.post("/login", loginLimiter, (req, res) => res.send("ok"));
