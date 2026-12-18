import { Router } from "express";

const router = Router();

router.post("/verify-otp", (req, res) => {
  res.json({ valid: req.body.code === "123456" });
});
router.get("/reset-password/:token", (req, res) => res.send(req.params.token));

export default router;
