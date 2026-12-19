exports.login = (req, res) => {
  res.cookie("session", "x", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
  });
  res.cookie("XSRF-TOKEN", "t", { secure: true, sameSite: "lax" });
  res.clearCookie("old");
};
