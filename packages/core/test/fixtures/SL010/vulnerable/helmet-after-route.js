const express = require("express");
const helmet = require("helmet");

const app = express();

app.get("/", (req, res) => res.send("home"));
app.post("/api/data", (req, res) => res.json(req.body));

app.use(helmet());
