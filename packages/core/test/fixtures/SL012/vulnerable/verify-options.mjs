import { verify } from "jsonwebtoken";

export function auth(token, cb) {
  verify(token, process.env.JWT_SECRET, { issuer: "me" });
  verify(token, process.env.JWT_SECRET, (err, user) => cb(err, user));
}
