exports.login = (req, res) => {
  res.cookie("session", makeToken());
  res.end();
};
