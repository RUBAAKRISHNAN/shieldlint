import * as z from "zod";

const list = z.string().transform((s) =>
  s
    .split(",")
    .map((x) => x.trim())
    .filter((x) => x !== ""),
);

const envSchema = z.object({
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "must be a postgresql:// URL"),
  // "*" is refused: the allow-list is the point of having CORS here.
  WEB_ORIGINS: list.pipe(z.array(z.url({ protocol: /^https?$/ })).min(1)),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
});

export interface Config {
  databaseUrl: string;
  webOrigins: string[];
  port: number;
  trustProxy: number;
}

/** Read the environment once, at startup. Throws with every problem, but never shows a value. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  ${String(i.path[0])}: ${i.message}`);
    throw new Error(`Invalid environment (see .env.example):\n${problems.join("\n")}`);
  }
  const e = result.data;
  return {
    databaseUrl: e.DATABASE_URL,
    webOrigins: e.WEB_ORIGINS,
    port: e.PORT,
    trustProxy: e.TRUST_PROXY,
  };
}
