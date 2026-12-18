const JWT_SECRET = process.env.JWT_SECRET;
const dbPassword = process.env.DB_PASSWORD;
const config = { apiKey: process.env.API_KEY, token: process.env.TOKEN };
if (!JWT_SECRET) throw new Error("JWT_SECRET is required");
module.exports = { JWT_SECRET, dbPassword, config };
