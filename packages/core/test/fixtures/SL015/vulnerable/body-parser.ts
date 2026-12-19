import bodyParser from "body-parser";
import express, { json } from "express";

const app = express();
app.use(bodyParser.json({ strict: true }));
app.use("/api", json({}));
