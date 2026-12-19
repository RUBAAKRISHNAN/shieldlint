import cors from "cors";
import express from "express";

const app = express();
const corsOptions = {
  origin: "*",
  methods: ["GET", "POST"],
  credentials: true,
};
app.use(cors(corsOptions));
app.options("/{*any}", cors(corsOptions));
