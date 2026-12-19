import type { NextFunction, Request, Response } from "express";

export function errorHandler(err: Error, req: Request, res: Response, next: NextFunction) {
  tracker.send(err);
  queue.write(err.stack);
  res.status(500).end();
}
