const jwt = require("jsonwebtoken");

const JWT_SECRET = "s3cr3t-jwt-key-123";

function sign(user) {
  return jwt.sign({ id: user.id }, JWT_SECRET, { expiresIn: "15m" });
}
module.exports = { sign };
