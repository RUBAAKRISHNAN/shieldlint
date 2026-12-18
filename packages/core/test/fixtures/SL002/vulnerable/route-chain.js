const express = require("express");
const app = express();

app
  .route("/signin")
  .get((req, res) => res.render("signin"))
  .post((req, res) => res.redirect("/"));
