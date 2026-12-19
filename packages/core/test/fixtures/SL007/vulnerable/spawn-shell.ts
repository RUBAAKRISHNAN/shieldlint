import * as cp from "node:child_process";
import type { Request, Response } from "express";

export function list(req: Request, res: Response) {
  const child = cp.spawn("ls", [req.query.dir as string], { shell: true });
  child.stdout.pipe(res);
}
