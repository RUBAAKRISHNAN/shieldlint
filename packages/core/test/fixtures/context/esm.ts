import express, { Router, type Request, type Response } from "express";
import { readFile } from "node:fs/promises";

const app = express();
const api: Router = Router();

api.get("/files/:name", async ({ params, query: { download } }: Request, res: Response) => {
  const file = params.name as string;
  const data = await readFile(file);
  res.send(download ? data : "");
});

app.use("/api", api);
export default app;
