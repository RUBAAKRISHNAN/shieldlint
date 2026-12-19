import type { Request, Response } from "express";

export async function show(_req: Request, res: Response) {
  const data = await (await fetch("https://api.example.com")).json();
  const logger = { json: () => 1 };
  logger.json();
  res.json(data);
}
