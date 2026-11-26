import { assert, it } from "@effect/vitest";
import { PluginContext } from "@t3tools/plugin-api";
import { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { makeStart } from "./index.ts";
import { defaults } from "./engine.ts";
it.effect("host scope cleanup, persistent settings and failed wake status", () =>
  Effect.gen(function* () {
    const stored = new Map<string, string>();
    let killed = 0;
    const unused = Effect.die("unused");
    const context = PluginContext.of({
      pluginId: "sleep-guard",
      dataDir: "/tmp/sleep-guard-test",
      storage: {
        get: (key) => Effect.sync(() => Option.fromNullishOr(stored.get(key))),
        set: (key, value) =>
          Effect.sync(() => {
            stored.set(key, value);
          }),
        remove: (key) =>
          Effect.sync(() => {
            stored.delete(key);
          }),
      },
      reportStatus: () => Effect.void,
      environment: { environmentId: unused, descriptor: unused, localOrigin: unused },
      deviceAccess: { issueCredential: () => unused, revokeAll: unused },
      dataBackup: {
        snapshot: unused,
        stageRestore: () => unused,
        pendingRestore: unused,
        cancelRestore: unused,
      },
      agentActivity: {
        changes: Stream.empty,
        read: () => unused,
        activeThreadIds: Effect.succeed([ThreadId.make("active-thread")]),
      },
      usage: { dailyTotals: () => unused },
    });
    const start = makeStart({
      platform: "darwin",
      now: () => 0,
      readPower: async () => "ac",
      spawn: () => {
        let alive = true;
        return {
          alive: () => alive,
          error: () => null,
          kill: () => {
            alive = false;
            killed++;
          },
        };
      },
      sendWake: async () => {
        throw new Error("test transport failure");
      },
    });
    const scope = yield* Scope.make();
    const instance = yield* start.pipe(
      Scope.provide(scope),
      Effect.provideService(PluginContext, context),
    );
    assert.isTrue((yield* instance.actions.status()).assertionHeld);
    const disabled = yield* instance.actions.configure({
      ...defaults,
      enabled: false,
      macAddress: "aa:bb:cc:dd:ee:ff",
    });
    assert.isFalse(disabled.assertionHeld);
    assert.equal(killed, 1);
    assert.include(stored.get("settings") ?? "", "aa:bb");
    const result = yield* instance.actions.wake({ macAddress: "aa:bb:cc:dd:ee:ff" });
    assert.isFalse(result.lastWake?.succeeded);
    assert.include(result.lastWake?.message ?? "", "test transport failure");
    assert.include(yield* instance.agentInstructions, "sleeping host cannot wake itself");
    yield* instance.actions.configure({ ...defaults });
    yield* Scope.close(scope, Exit.void);
    assert.equal(killed, 2);
  }),
);
