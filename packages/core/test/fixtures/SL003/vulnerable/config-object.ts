import session from "express-session";

export const config = {
  db: {
    host: "localhost",
    password: "hunter2-prod",
  },
  stripeKey: "sk_live_51HxYzAbCdEfGhIjKlMnOpQrSt",
};

export const sessionMiddleware = session({ secret: "keyboard-cat-secret", resave: false });
