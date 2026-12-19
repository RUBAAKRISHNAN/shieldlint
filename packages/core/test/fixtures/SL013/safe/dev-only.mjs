export function errorHandler(err, req, res, next) {
  res.status(500).json({
    message: "Something went wrong",
    stack: process.env.NODE_ENV === "production" ? undefined : err.stack,
  });
}
