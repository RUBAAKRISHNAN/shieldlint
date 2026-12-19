import type { Request, Response } from "express";

const options = {
  maxAge: 3600,
  httpOnly: true,
};

export function login(req: Request, res: Response) {
  res.cookie("session", "a", { maxAge: 1000, httpOnly: true });
  res.status(200).cookie("remember", "b", options).end();
}
