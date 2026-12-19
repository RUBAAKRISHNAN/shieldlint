const jwt = require("jsonwebtoken");

exports.check = (token) => jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
exports.make = (id) => jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: "15m" });
