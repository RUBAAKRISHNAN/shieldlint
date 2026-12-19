import express, { type ErrorRequestHandler } from "express";

const app = express();
const onError: ErrorRequestHandler = (err, _req, res, _next) => res.send(`Oops: ${err}`);
app.use(onError);
