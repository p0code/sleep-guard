import { definePlugin, PluginContext, PluginError, type PluginInstance } from "@t3tools/plugin-api";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { SettingsSchema, sleepGuardActions, type Status } from "./actions.ts";
import { defaults, KeepAwake, type Power } from "./engine.ts";
import { readPower, spawnAssertion } from "./platform.ts";
import { sendWake } from "./wol.ts";

export const makeStart = Effect.fn("SleepGuard.start")(function* (
  runtime = {
    platform: process.platform as string,
    spawn: spawnAssertion,
    readPower,
    sendWake,
    now: Date.now,
  },
) {
  const context = yield* PluginContext;
  const stored = yield* context.storage.get("settings");
  let settings = { ...defaults };
  if (Option.isSome(stored)) {
    const decoded = yield* Schema.decodeEffect(Schema.fromJsonString(SettingsSchema))(
      stored.value,
    ).pipe(Effect.option);
    if (Option.isSome(decoded)) settings = { ...decoded.value };
  }
  const engine = new KeepAwake(runtime.platform, runtime.spawn, runtime.now);
  yield* Effect.addFinalizer(() => Effect.sync(() => engine.stop()));
  const lock = yield* Semaphore.make(1);
  let lastWake: (typeof Status.Type)["lastWake"] = null;
  let state = engine.update(settings, 0, "unknown");
  const snapshot = () => ({ ...state, settings: { ...settings }, lastWake });
  const refresh = Effect.gen(function* () {
    const active = yield* context.agentActivity.activeThreadIds;
    const power = yield* Effect.promise<Power>(() => runtime.readPower());
    state = engine.update(settings, active.length, power);
    yield* context.reportStatus(state.text);
    return snapshot();
  });
  const safeRefresh = lock.withPermits(1)(
    refresh.pipe(
      Effect.catchCause(() =>
        Effect.gen(function* () {
          engine.release();
          state = {
            ...engine.update({ ...settings, enabled: false }, 0, "unknown"),
            reason: "Activity unavailable; retrying.",
            text: "Assertion not held: Activity unavailable; retrying.",
          };
          yield* context.reportStatus(state.text);
        }),
      ),
    ),
  );
  yield* safeRefresh;
  yield* context.agentActivity.changes.pipe(
    Stream.runForEach(() => safeRefresh),
    Effect.forkScoped,
  );
  // Polling also reconciles power changes, helper exits, grace expiry and a missed stream event.
  yield* Effect.gen(function* () {
    while (true) {
      yield* Effect.sleep("1 second");
      yield* safeRefresh;
    }
  }).pipe(Effect.forkScoped);
  return {
    actions: {
      status: () => lock.withPermits(1)(refresh),
      configure: (input) =>
        lock.withPermits(1)(
          Effect.gen(function* () {
            const encoded = yield* Schema.encodeEffect(Schema.fromJsonString(SettingsSchema))(
              input,
            ).pipe(
              Effect.mapError(
                (cause) => new PluginError({ message: "Could not encode settings.", cause }),
              ),
            );
            yield* context.storage.set("settings", encoded);
            settings = { ...input };
            if (!settings.enabled) engine.release();
            return yield* refresh;
          }),
        ),
      wake: (input) =>
        lock.withPermits(1)(
          Effect.gen(function* () {
            const result = yield* Effect.tryPromise({
              try: () => runtime.sendWake(input),
              catch: (cause) => new PluginError({ message: String(cause) }),
            }).pipe(Effect.result);
            const succeeded = result._tag === "Success";
            lastWake = {
              succeeded,
              message: succeeded
                ? "Magic packets sent; delivery and wake are not confirmed."
                : result.failure.message,
              at: DateTime.formatIso(yield* DateTime.now),
              macAddress: input.macAddress,
              broadcastAddress: input.broadcastAddress ?? "255.255.255.255",
            };
            return snapshot();
          }),
        ),
    },
    agentInstructions: Effect.succeed(
      "Before long autonomous runs, call the sleep-guard status action using the host plugin invoke tool (pluginId: sleep-guard, action: status, input: {}). Check that an assertion is held. A sleeping host cannot wake itself: another always-on machine on the same LAN/L2 network must call sleep-guard wake to send a magic packet.",
    ),
  } satisfies PluginInstance<typeof sleepGuardActions>;
});
export const startSleepGuard = makeStart();
export const sleepGuardPlugin = definePlugin({
  manifest: {
    id: "sleep-guard",
    name: "Sleep Guard",
    description:
      "Keep the host awake during agent work and send Wake-on-LAN packets from this machine.",
    version: "0.1.0",
    apiVersion: 1,
    unofficial: false,
    externalServices: [],
    capabilities: [
      "process:spawn",
      "orchestration:read-activity",
      "network:outbound",
      "agent:instructions",
    ],
    httpRoutes: [],
  },
  actions: sleepGuardActions,
  start: startSleepGuard,
});

export default sleepGuardPlugin;
