import { Router } from "express";

const router = Router();
// Route params are always strings, so they can't carry operators.
router.get("/users/:id", async (req, res) => {
  const { id } = req.params;
  res.json(await User.findOne({ _id: id, tenant: req.user.tenant }));
});
export default router;
