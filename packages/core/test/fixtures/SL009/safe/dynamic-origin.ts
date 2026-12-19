import cors from "cors";
import express from "express";

const app = express();
const allowed = new Set(["https://a.example.com"]);
app.use(cors({ origin: (o, cb) => cb(null, !!o && allowed.has(o)), credentials: true }));
app.use(cors({ origin: process.env.ORIGIN, credentials: true }));
