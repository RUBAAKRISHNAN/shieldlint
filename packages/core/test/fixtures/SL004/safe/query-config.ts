import type { Request, Response } from "express";

export async function show(req: Request, res: Response) {
  const id = req.params.id;
  const q = { text: "SELECT * FROM t WHERE id = $1", values: [id] };
  const result = await pool.query(q);
  res.json(result.rows);
}
