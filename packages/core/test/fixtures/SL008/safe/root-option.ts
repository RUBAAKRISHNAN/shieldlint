import type { Request, Response } from "express";

// Express refuses paths that leave `root`.
export const file = (req: Request, res: Response) =>
  res.sendFile(req.params.name, { root: "/srv/uploads" });
