import jwt from "jsonwebtoken";

const secret = "secret123";
export const a = jwt.sign({ id: 1 }, secret);
export const b = jwt.sign({ id: 1 }, "inline-secret", { expiresIn: "15m" });
