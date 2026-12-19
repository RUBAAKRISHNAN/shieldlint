exports.git = (req, res) => {
  const cp = require("child_process");
  res.send(cp.execSync(`git log ${req.params.branch}`));
};
