const path = require("path");
const fs = require("fs");

exports.file = (req, res) => {
  res.sendFile(path.basename(req.params.name), { root: path.join(__dirname, "uploads") });
  fs.createReadStream(path.join("uploads", path.basename(req.query.name)));
};
