import { Router } from "express";
import { pool } from "./db";

const router = Router();

router.get("/orders/:id", async (req, res) => {
  const { id } = req.params;
  const sql = `SELECT * FROM orders WHERE id = ${id}`;
  const [rows] = await pool.execute(sql);
  res.json(rows);
});

export default router;
