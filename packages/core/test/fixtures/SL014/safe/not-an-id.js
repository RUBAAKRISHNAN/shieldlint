exports.bySlug = async (req, res) => {
  const page = await Page.findOne({ slug: req.params.slug });
  const settings = await Settings.findOne({ name: "site" });
  const picked = req.body.list.find((x) => x.id === 1);
  res.json({ page, settings, picked });
};
