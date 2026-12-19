import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDatabaseStore } from "./reportStore.js";
import { ScanPool } from "./scanPool.js";

const config = loadConfig(process.env);
const store = createDatabaseStore(config.databaseUrl);
const pool = new ScanPool();

const server = createApp({
  scan: pool.scan,
  store,
  webOrigins: config.webOrigins,
  trustProxy: config.trustProxy,
}).listen(config.port, () => console.log(`ShieldLint API listening on port ${config.port}`));

/** Hosting platforms send SIGTERM before a restart: finish open requests, then stop. */
function shutdown(): void {
  server.close(() => {
    void Promise.allSettled([pool.close(), store.close()]).then(() => process.exit(0));
  });
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
