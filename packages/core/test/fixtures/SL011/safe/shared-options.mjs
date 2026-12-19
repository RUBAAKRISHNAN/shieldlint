import { cookieOptions } from "./config.js";

export function login(req, res) {
  // Options we can't see are not guessed about.
  res.cookie("session", "x", cookieOptions);
  res.cookie("other", "y", { ...cookieOptions, maxAge: 1 });
}
