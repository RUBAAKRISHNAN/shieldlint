import { exec as run, execSync } from "node:child_process";
import { promisify } from "node:util";

const execAsync = promisify(run);

export async function convert(req, res) {
  const { file } = req.body;
  await execAsync(`convert ${file} out.png`);
  let cmd = "identify ";
  cmd += file;
  execSync(cmd);
  res.end();
}
