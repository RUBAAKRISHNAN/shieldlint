import fs from "fs";
import type { Request, Response } from "express";

export async function tpl(req: Request, res: Response) {
  const { page } = req.query;
  res.send(await fs.promises.readFile("pages/" + page));
}
