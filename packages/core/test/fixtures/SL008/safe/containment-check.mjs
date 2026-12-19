import fs from "node:fs/promises";
import path from "node:path";

const root = path.resolve("uploads") + path.sep;

export async function read(req, res) {
  const full = path.resolve(root, req.query.name);
  if (!full.startsWith(root)) return res.status(400).end();
  res.send(await fs.readFile(full));
}
