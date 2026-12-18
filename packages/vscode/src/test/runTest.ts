/** Downloads a VS Code build (cached in .vscode-test/) and runs the integration tests in it. */
import * as path from "node:path";
import { runTests } from "@vscode/test-electron";

async function main(): Promise<void> {
  const root = path.resolve(__dirname, "../..");
  try {
    await runTests({
      extensionDevelopmentPath: root,
      extensionTestsPath: path.resolve(__dirname, "suite/index.js"),
      // Open the fixture folder; no other extensions, so results don't depend on the machine.
      launchArgs: [path.resolve(root, "test-fixtures"), "--disable-extensions", "--skip-welcome"],
    });
  } catch (err) {
    console.error("Integration tests failed", err);
    process.exit(1);
  }
}

void main();
