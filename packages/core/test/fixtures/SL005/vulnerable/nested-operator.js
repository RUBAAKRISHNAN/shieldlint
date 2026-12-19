exports.update = async (req, res) => {
  await db
    .collection("users")
    .updateOne({ $or: [{ name: "x" }], nick: { $ne: req.body.nick } }, { $set: { seen: true } });
  res.end();
};
