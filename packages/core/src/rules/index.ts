import type { Rule } from "../types.js";
import { sl001 } from "./sl001-security-headers.js";
import { sl002 } from "./sl002-auth-rate-limit.js";
import { sl003 } from "./sl003-hardcoded-secrets.js";
import { sl004 } from "./sl004-sql-injection.js";
import { sl010 } from "./sl010-middleware-order.js";

/** All rules, in the order they run. Each rule lives in its own file. */
export const rules: Rule[] = [sl001, sl002, sl003, sl004, sl010];

export { sl001, sl002, sl003, sl004, sl010 };
