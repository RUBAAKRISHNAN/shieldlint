import express from "express";
import cors from "cors";

const app = express();
app.use(cors({ origin: "https://example.com" }));
app.get("/api/items", (req, res) => res.json([]));

export default app;
