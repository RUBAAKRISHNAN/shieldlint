import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export async function read(req, res) {
  const file = join("uploads", req.query.name);
  const data = await readFile(file, "utf8");
  if (!data) createReadStream(`./logs/${req.query.day}.log`).pipe(res);
  res.send(data);
}
