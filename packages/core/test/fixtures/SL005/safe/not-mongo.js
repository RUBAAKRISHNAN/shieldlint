const crypto = require("crypto");
const _ = require("lodash");

exports.misc = async (req, res) => {
  const hash = crypto.createHash("sha256").update(req.body.text, "utf8").digest("hex");
  const item = _.find(req.body.items, { id: 1 });
  const first = req.body.items.find((i) => i.ok);
  const row = await Model.findOne({ where: { email: req.body.email } });
  await Model.update({ name: req.body.name }, { where: { id: 1 } });
  res.json({ hash, item, first, row });
};
