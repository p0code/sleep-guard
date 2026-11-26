// src/index.ts
import { definePlugin, PluginContext, PluginError } from "@t3tools/plugin-api";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema2 from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

// src/actions.ts
import * as Schema from "effect/Schema";
var SettingsSchema = Schema.Struct({
  enabled: Schema.Boolean,
  allowOnBattery: Schema.Boolean,
  graceSeconds: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3600 })),
  keepDisplayAwake: Schema.Boolean,
  macAddress: Schema.String,
  broadcastAddress: Schema.String
});
var Status = Schema.Struct({
  settings: SettingsSchema,
  assertionHeld: Schema.Boolean,
  activeThreads: Schema.Number,
  power: Schema.String,
  reason: Schema.String,
  text: Schema.String,
  lastRelease: Schema.NullOr(Schema.String),
  lastWake: Schema.NullOr(
    Schema.Struct({
      succeeded: Schema.Boolean,
      message: Schema.String,
      at: Schema.String,
      macAddress: Schema.String,
      broadcastAddress: Schema.String
    })
  )
});
var WakeInput = Schema.Struct({
  macAddress: Schema.String,
  broadcastAddress: Schema.optionalKey(Schema.String),
  port: Schema.optionalKey(Schema.Int),
  count: Schema.optionalKey(Schema.Int),
  intervalMs: Schema.optionalKey(Schema.Int)
});
var sleepGuardActions = {
  status: { input: Schema.Struct({}), output: Status },
  configure: { input: SettingsSchema, output: Status },
  wake: { input: WakeInput, output: Status }
};

// src/engine.ts
var defaults = {
  enabled: true,
  allowOnBattery: false,
  graceSeconds: 60,
  keepDisplayAwake: false,
  macAddress: "",
  broadcastAddress: "255.255.255.255"
};
var KeepAwake = class {
  child = null;
  idleSince = null;
  display = false;
  stopped = false;
  lastRelease = null;
  platform;
  spawn;
  now;
  constructor(platform, spawn2, now2 = Date.now) {
    this.platform = platform;
    this.spawn = spawn2;
    this.now = now2;
  }
  release() {
    if (this.child) {
      this.child.kill();
      this.child = null;
      this.lastRelease = new Date(this.now()).toISOString();
    }
  }
  stop() {
    this.stopped = true;
    this.release();
  }
  update(settings, activeThreads, power) {
    const now2 = this.now();
    if (activeThreads > 0) this.idleSince = null;
    else this.idleSince ??= now2;
    let reason = `${activeThreads} active threads`;
    const supported = this.platform === "darwin" || this.platform === "linux";
    const blocked = this.stopped ? "Unloaded" : !settings.enabled ? "Disabled" : !supported ? `Unsupported platform: ${this.platform}` : !settings.allowOnBattery && power !== "ac" ? power === "battery" ? "On battery; battery use disabled" : "Power source unknown; battery use disabled" : null;
    const grace = activeThreads === 0 && now2 - (this.idleSince ?? now2) < settings.graceSeconds * 1e3;
    if (blocked || activeThreads === 0 && !grace) {
      this.release();
      reason = blocked ?? "Idle; grace expired";
    } else {
      let renewing = false;
      if (this.child && !this.child.alive()) {
        renewing = true;
        const error = this.child.error();
        this.release();
        if (error) return this.status(activeThreads, power, `Assertion failed: ${error}`);
      }
      if (this.child && this.display !== settings.keepDisplayAwake) this.release();
      if (!this.child && (activeThreads > 0 || renewing && grace)) {
        this.display = settings.keepDisplayAwake;
        this.child = this.platform === "darwin" ? this.spawn("/usr/bin/caffeinate", [
          settings.keepDisplayAwake ? "-dims" : "-ims",
          "-t",
          "120"
        ]) : this.spawn("systemd-inhibit", [
          "--what=idle:sleep",
          "--who=p0code",
          "--why=agent task running",
          "sleep",
          "infinity"
        ]);
      }
      if (activeThreads === 0) reason = this.child ? "Idle; grace period" : "Idle";
      if (this.platform === "linux" && settings.keepDisplayAwake)
        reason += "; display inhibition unavailable";
    }
    return this.status(activeThreads, power, reason);
  }
  status(activeThreads, power, reason) {
    const assertionHeld = this.child !== null && this.child.alive();
    return {
      assertionHeld,
      activeThreads,
      power,
      reason,
      lastRelease: this.lastRelease,
      text: `${assertionHeld ? "Assertion held" : "Assertion not held"}: ${reason}`
    };
  }
};

// src/platform.ts
import { spawn, execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { promisify } from "node:util";
var exec = promisify(execFile);
var spawnAssertion = (command, args) => {
  const child = spawn(command, args, { stdio: "ignore" });
  let alive = true, error = null;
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
    }
  };
};
async function readPower(platform = process.platform) {
  try {
    if (platform === "darwin") {
      const { stdout } = await exec("/usr/bin/pmset", ["-g", "batt"], { timeout: 3e3 });
      return stdout.includes("'AC Power'") ? "ac" : stdout.includes("'Battery Power'") ? "battery" : "unknown";
    }
    if (platform === "linux") {
      const base = "/sys/class/power_supply";
      const supplies = await readdir(base);
      let hasBattery = false, knownAC = false;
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
  }
  return "unknown";
}

// src/wol.ts
import { createSocket } from "node:dgram";
import { isIPv4 } from "node:net";
function magicPacket(macAddress) {
  if (!/^([\da-f]{2}:){5}[\da-f]{2}$/i.test(macAddress) && !/^([\da-f]{2}-){5}[\da-f]{2}$/i.test(macAddress))
    throw new Error("Use six MAC octets separated by colons or hyphens.");
  const mac = Buffer.from(macAddress.replace(/[:-]/g, ""), "hex");
  return Buffer.concat([Buffer.alloc(6, 255), ...Array.from({ length: 16 }, () => mac)]);
}
async function sendWake(input, send = udpSend, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
  const packet = magicPacket(input.macAddress);
  const address = input.broadcastAddress ?? "255.255.255.255";
  const port = input.port ?? 9, count = input.count ?? 3, interval = input.intervalMs ?? 100;
  if (!isIPv4(address)) throw new Error("Broadcast address must be IPv4.");
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !Number.isInteger(count) || count < 1 || count > 10 || !Number.isInteger(interval) || interval < 0 || interval > 5e3)
    throw new Error("Invalid port, count (1\u201310), or interval (0\u20135000 ms).");
  for (let i = 0; i < count; i++) {
    if (i) await wait(interval);
    await send(packet, address, port);
  }
  return { sent: count, address, port };
}
function udpSend(packet, address, port) {
  return new Promise((resolve, reject) => {
    const socket = createSocket("udp4");
    let done = false;
    const timer = setTimeout(() => finish(new Error("UDP send timed out.")), 3e3);
    function finish(error) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
      }
      if (error) reject(error);
      else resolve();
    }
    socket.once("error", finish);
    socket.bind(0, () => {
      if (done) return;
      try {
        socket.setBroadcast(true);
        socket.send(packet, port, address, finish);
      } catch (cause) {
        finish(cause instanceof Error ? cause : new Error(String(cause)));
      }
    });
  });
}

// src/index.ts
var makeStart = Effect.fn("SleepGuard.start")(function* (runtime = {
  platform: process.platform,
  spawn: spawnAssertion,
  readPower,
  sendWake,
  now: Date.now
}) {
  const context = yield* PluginContext;
  const stored = yield* context.storage.get("settings");
  let settings = { ...defaults };
  if (Option.isSome(stored)) {
    const decoded = yield* Schema2.decodeEffect(Schema2.fromJsonString(SettingsSchema))(
      stored.value
    ).pipe(Effect.option);
    if (Option.isSome(decoded)) settings = { ...decoded.value };
  }
  const engine = new KeepAwake(runtime.platform, runtime.spawn, runtime.now);
  yield* Effect.addFinalizer(() => Effect.sync(() => engine.stop()));
  const lock = yield* Semaphore.make(1);
  let lastWake = null;
  let state = engine.update(settings, 0, "unknown");
  const snapshot = () => ({ ...state, settings: { ...settings }, lastWake });
  const refresh = Effect.gen(function* () {
    const active = yield* context.agentActivity.activeThreadIds;
    const power = yield* Effect.promise(() => runtime.readPower());
    state = engine.update(settings, active.length, power);
    yield* context.reportStatus(state.text);
    return snapshot();
  });
  const safeRefresh = lock.withPermits(1)(
    refresh.pipe(
      Effect.catchCause(
        () => Effect.gen(function* () {
          engine.release();
          state = {
            ...engine.update({ ...settings, enabled: false }, 0, "unknown"),
            reason: "Activity unavailable; retrying.",
            text: "Assertion not held: Activity unavailable; retrying."
          };
          yield* context.reportStatus(state.text);
        })
      )
    )
  );
  yield* safeRefresh;
  yield* context.agentActivity.changes.pipe(
    Stream.runForEach(() => safeRefresh),
    Effect.forkScoped
  );
  yield* Effect.gen(function* () {
    while (true) {
      yield* Effect.sleep("1 second");
      yield* safeRefresh;
    }
  }).pipe(Effect.forkScoped);
  return {
    actions: {
      status: () => lock.withPermits(1)(refresh),
      configure: (input) => lock.withPermits(1)(
        Effect.gen(function* () {
          const encoded = yield* Schema2.encodeEffect(Schema2.fromJsonString(SettingsSchema))(
            input
          ).pipe(
            Effect.mapError(
              (cause) => new PluginError({ message: "Could not encode settings.", cause })
            )
          );
          yield* context.storage.set("settings", encoded);
          settings = { ...input };
          if (!settings.enabled) engine.release();
          return yield* refresh;
        })
      ),
      wake: (input) => lock.withPermits(1)(
        Effect.gen(function* () {
          const result2 = yield* Effect.tryPromise({
            try: () => runtime.sendWake(input),
            catch: (cause) => new PluginError({ message: String(cause) })
          }).pipe(Effect.result);
          const succeeded = result2._tag === "Success";
          lastWake = {
            succeeded,
            message: succeeded ? "Magic packets sent; delivery and wake are not confirmed." : result2.failure.message,
            at: DateTime.formatIso(yield* DateTime.now),
            macAddress: input.macAddress,
            broadcastAddress: input.broadcastAddress ?? "255.255.255.255"
          };
          return snapshot();
        })
      )
    },
    agentInstructions: Effect.succeed(
      "Before long autonomous runs, call the sleep-guard status action using the host plugin invoke tool (pluginId: sleep-guard, action: status, input: {}). Check that an assertion is held. A sleeping host cannot wake itself: another always-on machine on the same LAN/L2 network must call sleep-guard wake to send a magic packet."
    )
  };
});
var startSleepGuard = makeStart();
var sleepGuardPlugin = definePlugin({
  manifest: {
    id: "sleep-guard",
    name: "Sleep Guard",
    description: "Keep the host awake during agent work and send Wake-on-LAN packets from this machine.",
    version: "0.1.0",
    apiVersion: 1,
    unofficial: false,
    externalServices: [],
    capabilities: [
      "process:spawn",
      "orchestration:read-activity",
      "network:outbound",
      "agent:instructions"
    ],
    httpRoutes: []
  },
  actions: sleepGuardActions,
  start: startSleepGuard
});
var index_default = sleepGuardPlugin;
export {
  index_default as default,
  makeStart,
  sleepGuardPlugin,
  startSleepGuard
};
