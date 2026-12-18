// Names that mention secrets but hold labels, field names and messages, not secrets.
export const passwordField = "password";
export const TOKEN_HEADER = "x-auth-token";
export const tokenType = "Bearer";
export const messages = { password: "Password must be at least 8 characters" };
export const input = { type: "password", name: "password", placeholder: "Your password" };
export const empty = { secret: "" };
