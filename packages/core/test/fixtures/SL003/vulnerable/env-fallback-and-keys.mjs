const secret = process.env.SESSION_SECRET || "dev-session-secret";
const client = new S3Client({ credentials: { accessKeyId: "AKIAIOSFODNN7EXAMPLE" } });
const gh = new Octokit({ auth: "ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789" });
export { secret, client, gh };
