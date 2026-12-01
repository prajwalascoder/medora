import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:https";
import next from "next";
const dir = await mkdtemp(join(tmpdir(), "medora-test-cert-"));
let key, cert;
try {
  const keyFile = join(dir, "key.pem"),
    certFile = join(dir, "cert.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-keyout",
      keyFile,
      "-out",
      certFile,
    ],
    { stdio: "ignore" },
  );
  [key, cert] = await Promise.all([readFile(keyFile), readFile(certFile)]);
} finally {
  await rm(dir, { recursive: true, force: true });
}
const app = next({ dev: false, hostname: "127.0.0.1", port: 3107 });
await app.prepare();
createServer({ key, cert }, app.getRequestHandler()).listen(3107, "127.0.0.1");
