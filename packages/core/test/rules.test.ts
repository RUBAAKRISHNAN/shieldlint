import { rules } from "../src/rules/index.js";
import { describeRuleFixtures } from "./harness.js";

for (const rule of rules) describeRuleFixtures(rule);
