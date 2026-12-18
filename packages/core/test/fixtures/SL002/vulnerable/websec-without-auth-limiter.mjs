import express from "express";
import { websec } from "websec-kit";

const app = express();
const security = websec({ rateLimit: { enabled: false } });

app.post("/api/auth/signup", (req, res) => res.status(201).end());
app.use(security);
