export function railwayBackendOrigin() {
  const value = process.env.RAILWAY_BACKEND_URL?.trim();
  if (!value) return null;
  const url = new URL(value);
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "RAILWAY_BACKEND_URL must be an HTTPS origin, without an API path.",
    );
  }
  return url.origin;
}
