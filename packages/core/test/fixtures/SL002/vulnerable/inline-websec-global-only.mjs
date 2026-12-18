import express from "express";
import { websec } from "websec-kit";

const app = express();
app.use(websec());

app.post("/auth/reset-password", (req, res) => res.status(202).end());
