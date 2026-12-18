import express from "express";
import rateLimit from "express-rate-limit";

const app = express();
const limiter = rateLimit({ windowMs: 60_000, limit: 100 });

app.get("/health", (_req, res) => res.send("ok"));
app.get("/api/items", (_req, res) => res.json([]));
app.use(limiter);
