import { websec } from "websec-kit";

const security = websec();
const jar = { cookie: (name: string, value: string) => `${name}=${value}` };

export function login(_req: unknown, res: never) {
  security.secureCookie(res, "session", "x");
  return jar.cookie("a", "b");
}
