/** Saves through the browser. An empty name keeps the one the server gives. */
export function saveUrl(url: string, name = "") {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
}
