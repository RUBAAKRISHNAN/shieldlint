import vm from "node:vm";

export function run(req, res) {
  // The code is fixed; user data is only passed in as a value.
  res.json(vm.runInNewContext("a + 1", { a: req.body.a }));
}
