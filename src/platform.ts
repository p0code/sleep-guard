// @effect-diagnostics nodeBuiltinImport:off -- Native process adapter exposes a synchronous kill handle for scope cleanup and fake-spawner tests.
import { spawn, execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { promisify } from "node:util";
import type { Power, Spawner } from "./engine.ts";
const exec = promisify(execFile);
export const spawnAssertion: Spawner = (command, args) => {
  const child = spawn(command, args, { stdio: "ignore" });
  let alive = true,
    error: string | null = null;
  child.once("error", (cause) => {
    error = cause.message;
    alive = false;
  });
  child.once("exit", (code) => {
    alive = false;
    if (code && !error) error = `helper exited ${code}`;
  });
  return {
    alive: () => alive,
    error: () => error,
    kill: () => {
      child.kill("SIGTERM");
      alive = false;
    },
  };
};
export async function readPower(platform = process.platform): Promise<Power> {
  try {
    if (platform === "darwin") {
      const { stdout } = await exec("/usr/bin/pmset", ["-g", "batt"], { timeout: 3000 });
      return stdout.includes("'AC Power'")
        ? "ac"
        : stdout.includes("'Battery Power'")
          ? "battery"
          : "unknown";
    }
    if (platform === "linux") {
      const base = "/sys/class/power_supply";
      const supplies = await readdir(base);
      let hasBattery = false,
        knownAC = false;
      for (const name of supplies) {
        const type = (await readFile(`${base}/${name}/type`, "utf8")).trim();
        if (type === "Battery") hasBattery = true;
        if (["Mains", "USB", "USB_C"].includes(type)) {
          knownAC = true;
          if ((await readFile(`${base}/${name}/online`, "utf8")).trim() === "1") return "ac";
        }
      }
      return hasBattery && knownAC ? "battery" : "unknown";
    }
  } catch {
    /* Unknown fails closed unless battery use is explicitly allowed. */
  }
  return "unknown";
}
