import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const packageRoot = fileURLToPath(new URL("../", import.meta.url));

// Packing first makes npm install a real copy, rather than a link to this checkout.
export async function installLocal({ prefix } = {}) {
  const npmCli = process.env.npm_execpath;
  if (!npmCli) throw new Error("Run npm run install:local from the official package.");
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "xiaoxiong-install-"));
  let archive;
  const run = (args, capture = false) => {
    const result = spawnSync(process.execPath, [npmCli, ...args], {
      cwd: packageRoot,
      encoding: "utf8",
      stdio: capture ? "pipe" : "inherit",
    });
    if (result.error) throw result.error;
    if (result.status !== 0)
      throw new Error(result.stderr?.trim() || `npm ${args[0]} failed (${result.status})`);
    return result.stdout;
  };
  try {
    const packed = JSON.parse(run(["pack", "--json", "--pack-destination", temporary], true));
    archive = path.join(temporary, packed[0].filename);
    run(["install", "--global", "--no-audit", "--no-fund", ...(prefix ? ["--prefix", prefix] : []), archive]);
    return { name: packed[0].name, version: packed[0].version };
  } finally {
    if (archive) await fs.unlink(archive);
    await fs.rmdir(temporary);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(await fs.realpath(process.argv[1])).href) {
  try {
    const result = await installLocal();
    console.log(`Installed ${result.name}@${result.version}. Run xiaoxiong --version to verify the installed entry.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
