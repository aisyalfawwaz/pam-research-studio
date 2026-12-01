import { createServer } from "vite";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
await import("./build-electron.mjs");
const vite = await createServer();
let origin;
try {
  await vite.listen();
  const url = vite.resolvedUrls?.local.find(
    (value) => new URL(value).hostname === "127.0.0.1",
  );
  if (!url) throw new Error("Vite did not expose a loopback URL.");
  origin = new URL(url).origin;
} catch (error) {
  await vite.close();
  throw error;
}
console.log(`PAM Research Studio development renderer: ${origin}`);
const require = createRequire(import.meta.url);
const electronEnvironment = { ...process.env, PAM_DEV_URL: origin };
delete electronEnvironment.ELECTRON_RUN_AS_NODE;
const child = spawn(require("electron"), ["."], {
  stdio: "inherit",
  windowsHide: false,
  env: electronEnvironment,
});
child.once("error", async (error) => {
  console.error("Could not launch PAM Research Studio.", error.message);
  await vite.close();
  process.exitCode = 1;
});
child.once("exit", async (code) => {
  await vite.close();
  process.exit(code ?? 0);
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => child.kill());
