const jwt = require("jsonwebtoken");

exports.auth = (req, res, next) => {
  req.user = jwt.verify(req.headers.authorization, process.env.JWT_SECRET);
  next();
};
