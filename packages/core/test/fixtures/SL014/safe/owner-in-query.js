const app = require("express")();

app.get("/invoices/:id", async (req, res) => {
  res.json(await Invoice.findOne({ _id: req.params.id, ownerId: req.user.id }));
});
