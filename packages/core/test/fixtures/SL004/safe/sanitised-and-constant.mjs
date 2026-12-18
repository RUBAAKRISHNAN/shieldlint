export async function list(req, res) {
  const limit = Number(req.query.limit) || 20;
  const rows = await db.query(`SELECT * FROM posts ORDER BY created_at DESC LIMIT ${limit}`);
  const tagged = await prisma.$queryRaw`SELECT * FROM "User" WHERE email = ${req.query.email}`;
  const search = await client.query({ index: "posts", q: req.query.q });
  res.json({ rows, tagged, search });
}
