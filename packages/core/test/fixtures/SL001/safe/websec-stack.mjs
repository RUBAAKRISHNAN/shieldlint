import express from "express";
import { websec } from "websec-kit";

const app = express();
const security = websec();
app.use(security);
app.get("/", (req, res) => res.send("hello"));
app.use(security.errorHandler());
