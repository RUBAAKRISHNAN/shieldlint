import express from "express";
import { websec } from "websec-kit";

const app = express();
app.use(websec());
app.post("/find", async (req, res) => res.json(await User.findOne({ email: req.body.email })));
