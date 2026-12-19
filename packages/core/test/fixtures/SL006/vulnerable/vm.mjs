import vm from "node:vm";
import { runInNewContext } from "vm";

export function run(req, res) {
  const script = new vm.Script(req.body.code);
  res.json([script.runInThisContext(), runInNewContext(req.body.other, {})]);
}
