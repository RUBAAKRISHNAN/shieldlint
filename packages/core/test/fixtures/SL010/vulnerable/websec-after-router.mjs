import express from "express";
import { websec } from "websec-kit";
import apiRouter from "./routes/api.js";

const app = express();
const security = websec();

app.use("/api", apiRouter);
app.use(security);
