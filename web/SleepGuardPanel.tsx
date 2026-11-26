// Copy into apps/web/src/components/settings; see README for registration.
import type { EnvironmentId } from "@t3tools/contracts";
import { SLEEP_GUARD_PLUGIN_ID, Status } from "@p0code/sleep-guard/actions";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useEffect, useState } from "react";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
const decode = Schema.decodeUnknownOption(Status);
export function SleepGuardDisclosure() {
  return (
    <p className="text-muted-foreground">
      Runs sleep assertion helpers while threads work or wait. Wake packets are sent from this
      server; a sleeping Mac needs another always-on LAN machine.
    </p>
  );
}
export function SleepGuardPanel({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const invoke = useAtomCommand(serverEnvironment.pluginsInvoke);
  const [state, setState] = useState<typeof Status.Type | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const call = async (action: "status" | "configure" | "wake", input: unknown) => {
    setBusy(true);
    try {
      const result = await invoke({
        environmentId,
        input: { pluginId: SLEEP_GUARD_PLUGIN_ID, action, input },
      });
      if (result._tag !== "Success") {
        setError("Plugin request failed. Check the server status.");
        return;
      }
      const decoded = decode(result.value);
      if (Option.isSome(decoded)) {
        setState(decoded.value);
        setError("");
      } else setError("Invalid response from Sleep Guard.");
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- settings and assertion state are owned by the plugin.
  useEffect(() => {
    let mounted = true;
    const refresh = async () => {
      const result = await invoke({
        environmentId,
        input: { pluginId: SLEEP_GUARD_PLUGIN_ID, action: "status", input: {} },
      });
      if (!mounted || result._tag !== "Success") return;
      const decoded = decode(result.value);
      if (Option.isSome(decoded)) setState(decoded.value);
    };
    void refresh().catch(() => {
      if (mounted) setError("Could not refresh status.");
    });
    const timer = setInterval(() => void refresh().catch(() => {}), 5000);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, [environmentId, invoke]);
  if (!state) return <p>{error || "Loading Sleep Guard…"}</p>;
  const settings = state.settings;
  const save = (patch: Partial<typeof settings>) =>
    void call("configure", { ...settings, ...patch });
  return (
    <div className="space-y-3">
      <p role="status">
        {state.text} · {state.activeThreads} active threads · Power: {state.power}
      </p>
      <p>Last release: {state.lastRelease ?? "Never"}</p>
      <label className="flex gap-2">
        <input
          type="checkbox"
          checked={settings.enabled}
          disabled={busy}
          onChange={(e) => save({ enabled: e.target.checked })}
        />
        Keep awake during agent work
      </label>
      <label className="flex gap-2">
        <input
          type="checkbox"
          checked={settings.allowOnBattery}
          disabled={busy}
          onChange={(e) => save({ allowOnBattery: e.target.checked })}
        />
        Allow on battery (also allows unknown power sources)
      </label>
      <label className="flex gap-2">
        <input
          type="checkbox"
          checked={settings.keepDisplayAwake}
          disabled={busy}
          onChange={(e) => save({ keepDisplayAwake: e.target.checked })}
        />
        Also keep display awake (macOS)
      </label>
      <label>
        Idle grace (seconds, 0–3600)
        <Input
          type="number"
          min={0}
          max={3600}
          defaultValue={settings.graceSeconds}
          disabled={busy}
          onBlur={(e) => {
            const value = Number(e.target.value);
            if (Number.isInteger(value) && value >= 0 && value <= 3600)
              save({ graceSeconds: value });
          }}
        />
      </label>
      <fieldset className="space-y-2">
        <legend>Wake this Mac</legend>
        <p className="text-muted-foreground">
          This sends from the selected server. The Mac cannot wake itself. Run Sleep Guard on
          another always-on device on the same L2 LAN (or a tunnel into it), and select that
          environment to wake the sleeping Mac. Enable “Wake for network access”; the Mac must be
          sleeping, usually on Ethernet or supported WoWLAN.
        </p>
        <label>
          Target MAC
          <Input
            aria-label="Target MAC"
            defaultValue={settings.macAddress}
            disabled={busy}
            onBlur={(e) => save({ macAddress: e.target.value })}
          />
        </label>
        <label>
          Broadcast IPv4
          <Input
            aria-label="Broadcast IPv4"
            defaultValue={settings.broadcastAddress}
            disabled={busy}
            onBlur={(e) => save({ broadcastAddress: e.target.value })}
          />
        </label>
        <Button
          disabled={busy || !settings.macAddress}
          onClick={() =>
            void call("wake", {
              macAddress: settings.macAddress,
              broadcastAddress: settings.broadcastAddress,
            })
          }
        >
          Send magic packet
        </Button>
        <p>
          {state.lastWake
            ? `${state.lastWake.succeeded ? "Sent" : "Failed"} to ${state.lastWake.macAddress}: ${state.lastWake.message}`
            : "No wake attempt in this plugin session."}
        </p>
      </fieldset>
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}
