export function set(request, response) {
  response.cookie("theme", "dark", {});
  response.cookie("XSRF-TOKEN", "t");
}
