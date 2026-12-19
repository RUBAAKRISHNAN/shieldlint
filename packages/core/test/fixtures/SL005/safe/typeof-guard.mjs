export async function login(req, res) {
  const { email } = req.body;
  if (typeof email !== "string") return res.status(400).end();
  res.json(await User.findOne({ email }));
}
