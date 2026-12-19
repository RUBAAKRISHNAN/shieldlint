import { Router } from "express";
import { requireAdmin, authorize } from "./auth.js";

const router = Router();
router.get("/users/:id", requireAdmin, async (req, res) =>
  res.json(await User.findById(req.params.id)),
);
router.get("/posts/:id", authorize("editor"), async (req, res) => {
  res.json(await Post.findById(req.params.id));
});
export default router;
