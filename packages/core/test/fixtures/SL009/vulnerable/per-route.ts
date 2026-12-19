import cors from "cors";
import { Router } from "express";

const router = Router();
router.get("/me", cors({ credentials: true, origin: true }), (req, res) => res.json(req.user));
export default router;
