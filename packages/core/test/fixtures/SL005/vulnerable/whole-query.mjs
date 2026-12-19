export async function search(req, res) {
  const products = await Product.find(req.query);
  res.json(products);
}
