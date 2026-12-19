exports.run = (req, res) => {
  const one = eval("1 + 1");
  const two = new Function("a", "return a * 2")(Number(req.query.a));
  res.json({ one, two });
};
