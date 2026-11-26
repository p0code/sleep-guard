import * as Schema from "effect/Schema";
export const SLEEP_GUARD_PLUGIN_ID = "sleep-guard";
export const SettingsSchema = Schema.Struct({
  enabled: Schema.Boolean,
  allowOnBattery: Schema.Boolean,
  graceSeconds: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3600 })),
  keepDisplayAwake: Schema.Boolean,
  macAddress: Schema.String,
  broadcastAddress: Schema.String,
});
export const Status = Schema.Struct({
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
      broadcastAddress: Schema.String,
    }),
  ),
});
export const WakeInput = Schema.Struct({
  macAddress: Schema.String,
  broadcastAddress: Schema.optionalKey(Schema.String),
  port: Schema.optionalKey(Schema.Int),
  count: Schema.optionalKey(Schema.Int),
  intervalMs: Schema.optionalKey(Schema.Int),
});
export const sleepGuardActions = {
  status: { input: Schema.Struct({}), output: Status },
  configure: { input: SettingsSchema, output: Status },
  wake: { input: WakeInput, output: Status },
};
