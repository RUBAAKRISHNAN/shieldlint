import type { Rule } from "../types.js";
import { sl001 } from "./sl001-security-headers.js";
import { sl002 } from "./sl002-auth-rate-limit.js";
import { sl003 } from "./sl003-hardcoded-secrets.js";
import { sl004 } from "./sl004-sql-injection.js";
import { sl005 } from "./sl005-nosql-injection.js";
import { sl006 } from "./sl006-code-injection.js";
import { sl007 } from "./sl007-command-injection.js";
import { sl008 } from "./sl008-path-traversal.js";
import { sl009 } from "./sl009-insecure-cors.js";
import { sl010 } from "./sl010-middleware-order.js";
import { sl011 } from "./sl011-insecure-cookie.js";
import { sl012 } from "./sl012-weak-jwt.js";
import { sl013 } from "./sl013-error-leak.js";
import { sl014 } from "./sl014-idor.js";
import { sl015 } from "./sl015-body-limit.js";

/** All rules, in the order they run. Each rule lives in its own file. */
export const rules: Rule[] = [
  sl001,
  sl002,
  sl003,
  sl004,
  sl005,
  sl006,
  sl007,
  sl008,
  sl009,
  sl010,
  sl011,
  sl012,
  sl013,
  sl014,
  sl015,
];
