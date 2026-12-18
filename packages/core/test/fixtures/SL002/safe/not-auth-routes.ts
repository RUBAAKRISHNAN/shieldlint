import express from "express";

const app = express();
// GET /login only renders the form; other routes are not authentication routes.
app.get("/login", (_req, res) => res.render("login"));
app.post("/api/logout", (_req, res) => res.end());
app.post("/api/products", (_req, res) => res.status(201).end());
app.get("/catalogue", (_req, res) => res.json([]));
