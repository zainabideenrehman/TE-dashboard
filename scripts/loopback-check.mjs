import http from "node:http";

// Node fetch can replace a supplied Host header. Use HTTP directly so smoke
// tests exercise the production HTTPS Host/Origin guard through loopback.
export function loopbackCheck(base, route, { method = "GET", headers = {}, body } = {}) {
  const target = new URL(route, base);
  if (base.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(base.hostname) || target.origin !== base.origin) {
    throw Error("Smoke checks must target loopback.");
  }
  return new Promise((resolve, reject) => {
    const request = http.request(target, { method, headers, signal: AbortSignal.timeout(240_000) }, response => {
      const chunks = [];
      let size = 0;
      response.on("data", chunk => {
        size += chunk.length;
        if (size > 64 * 1024 * 1024) { response.destroy(Error("Smoke response exceeds the supported bound.")); return; }
        chunks.push(chunk);
      });
      response.on("error", reject);
      response.on("end", () => resolve(new Response(Buffer.concat(chunks), { status: response.statusCode || 500 })));
    });
    request.on("error", reject);
    request.end(body);
  });
}
