import type { Request, Response } from "express";

export function run(req: Request, res: Response) {
  const body = req.body.formula as string;
  const fn = new Function("x", `return ${body}`);
  res.json(fn(1));
}
