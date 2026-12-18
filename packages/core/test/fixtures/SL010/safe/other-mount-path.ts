import express from "express";
import rateLimit from "express-rate-limit";

const app = express();
app.get("/public/info", (_req, res) => res.send("info"));
// This limiter only covers /api, and no /api route was registered before it.
app.use("/api", rateLimit({ windowMs: 60_000, limit: 50 }));
app.get("/api/items", (_req, res) => res.json([]));
