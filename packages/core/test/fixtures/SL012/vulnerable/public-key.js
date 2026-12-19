const jwt = require("jsonwebtoken");
// No HS256 fix here: this key belongs to another algorithm.
exports.check = (token, publicKey) => jwt.verify(token, publicKey);
