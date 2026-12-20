const productionOrigin = "https://admin.azumipty.com";

export function deploymentOrigin(): string {
  const value = process.env.APP_ORIGIN ?? productionOrigin;
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error("APP_ORIGIN must be an HTTPS origin.");
  }
  return url.origin;
}

export function isPreview() {
  return deploymentOrigin() !== productionOrigin;
}

export function acceptsHost(host: string | null) {
  if (process.env.NODE_ENV !== "production") return true;
  return host?.toLowerCase() === new URL(deploymentOrigin()).host;
}

export function hasSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host || !acceptsHost(host)) return false;

  try {
    const url = new URL(origin);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.origin === origin &&
      url.host === host.toLowerCase() &&
      (process.env.NODE_ENV !== "production" || origin === deploymentOrigin())
    );
  } catch {
    return false;
  }
}

export function getSameOriginUrl(request: Request, path: string): URL {
  if (!hasSameOrigin(request)) throw new Error("Unexpected request origin.");
  const expectedOrigin = request.headers.get("origin")!;
  const destination = new URL(path, expectedOrigin);
  if (destination.origin !== expectedOrigin) {
    throw new Error("Redirect destination must remain on the request origin.");
  }
  return destination;
}
