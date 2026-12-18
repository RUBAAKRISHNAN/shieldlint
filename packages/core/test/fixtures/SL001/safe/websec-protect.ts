import express from "express";
import websec from "websec-kit";

const app = express();
websec.protect(app, (app) => {
  app.get("/", (_req, res) => res.send("hello"));
});
