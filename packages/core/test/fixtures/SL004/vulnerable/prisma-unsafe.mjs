export async function byEmail(req, res) {
  const users = await prisma.$queryRawUnsafe(
    `SELECT * FROM "User" WHERE email = '${req.query.email}'`,
  );
  res.json(users);
}
