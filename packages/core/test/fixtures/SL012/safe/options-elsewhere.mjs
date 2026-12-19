import jwt from "jsonwebtoken";
import { jwtOptions, done } from "./config.js";

const local = { algorithms: ["RS256"] };
export const a = (t, key) => jwt.verify(t, key, jwtOptions);
export const b = (t, key) => jwt.verify(t, key, local, done);
export const c = (t, key) => jwt.verify(t, key, { ...jwtOptions });
