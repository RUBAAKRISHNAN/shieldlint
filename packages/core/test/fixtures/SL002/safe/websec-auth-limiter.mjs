import express from "express";
import { websec } from "websec-kit";

const app = express();
const security = websec();
app.use(security);

app.post("/login", security.authLimiter(), (req, res) => res.json({ ok: true }));
app.post("/register", security.authLimiter(), (req, res) => res.status(201).end());
