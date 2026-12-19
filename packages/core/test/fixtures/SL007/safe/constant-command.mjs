import { exec } from "node:child_process";

export function uptime(req, res) {
  const lines = Number(req.query.lines);
  exec(`tail -n ${lines} app.log`, (err, out) => res.send(out));
}
