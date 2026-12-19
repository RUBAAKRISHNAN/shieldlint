import type { Request, Response } from "express";

// A function that only happens to be called `evaluate` / is imported from a parser library.
import { evaluate } from "./calculator";

export const calc = (req: Request, res: Response) => res.json(evaluate(req.query.expr));
