import express from "express";
import { jsonOptions } from "./config.js";

const app = express();
app.use(express.json(jsonOptions));
app.use(express.json({ ...jsonOptions }));
