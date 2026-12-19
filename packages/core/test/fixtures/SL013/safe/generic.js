const app = require("express")();

app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(err.status || 500).json({ error: "Internal server error" });
});
