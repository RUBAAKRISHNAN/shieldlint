exports.login = async (req, res) => {
  const user = await User.findOne({ email: String(req.body.email) });
  const same = await User.findOne({ email: { $eq: req.body.email } });
  const trimmed = await User.findOne({ email: req.body.email.trim() });
  res.json({ user, same, trimmed });
};
