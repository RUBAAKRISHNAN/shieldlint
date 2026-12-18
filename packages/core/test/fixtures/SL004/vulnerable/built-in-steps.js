exports.search = async (req, res) => {
  const term = req.body.term;
  let sql = "SELECT id, title FROM posts WHERE 1=1";
  if (term) sql += " AND title LIKE '%" + term + "%'";
  const rows = await knex.raw(sql);
  res.json(rows);
};
