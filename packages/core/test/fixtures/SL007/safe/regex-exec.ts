import type { Request, Response } from "express";
import Database from "better-sqlite3";

const db = new Database("x.db");

export function parse(req: Request, res: Response) {
  const m = /^(\d+)$/.exec(req.query.n as string);
  const re = new RegExp("a");
  db.exec("VACUUM");
  res.json([m, re.exec(req.body.text)]);
}
