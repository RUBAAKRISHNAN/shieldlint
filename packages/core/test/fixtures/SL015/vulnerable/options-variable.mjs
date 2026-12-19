import express from "express";

const app = express();
const options = { type: "application/json" };
app.use(express.json(options));
