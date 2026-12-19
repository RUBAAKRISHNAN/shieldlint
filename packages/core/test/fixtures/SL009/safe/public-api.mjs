import cors from "cors";
import express from "express";

// Open to everyone, but without cookies: fine for a public API.
const app = express();
app.use(cors({ origin: "*" }));
app.use("/v2", cors());
