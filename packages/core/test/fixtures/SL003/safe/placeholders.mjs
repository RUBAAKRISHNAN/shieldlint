// Example config with obvious placeholders.
export const example = {
  apiKey: "<YOUR_API_KEY>",
  password: "********",
  token: "xxxx",
};
const passwordMinLength = 8;
export function check(password) {
  return password.length >= passwordMinLength;
}
