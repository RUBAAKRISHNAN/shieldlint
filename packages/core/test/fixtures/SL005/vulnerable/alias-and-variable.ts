import type { Request, Response } from "express";

export async function remove(req: Request, res: Response) {
  const { token } = req.body;
  const filter = { token };
  await Session.deleteMany(filter);
  res.status(204).end();
}
