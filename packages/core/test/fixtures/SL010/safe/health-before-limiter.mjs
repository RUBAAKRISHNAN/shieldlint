import express from "express";
import rateLimit from "express-rate-limit";

const app = express();
// Health checks are registered first on purpose, so the limiter doesn't block probes.
app.get("/healthz", (req, res) => res.send("ok"));
app.use(rateLimit({ windowMs: 60_000, limit: 100 }));
app.get("/api/items", (req, res) => res.json([]));
