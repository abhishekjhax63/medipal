/**
 * Sensor monitoring controls (spec §3B).
 *
 * The caveat at the bottom is not decoration: a web page physically cannot watch
 * the accelerometer once the tab is backgrounded or the phone is locked, and the
 * panel states that plainly rather than implying protection it cannot provide.
 */

import { Activity, Gauge, ShieldAlert, Smartphone, Sparkles } from "lucide-react";
import { useEmergency } from "@/context/EmergencyContext";
import { cn } from "@/lib/cn";

const PERMISSION_COPY: Record<string, string> = {
  unsupported: "This browser does not expose motion sensors.",
  prompt: "Motion permission has not been requested yet.",
  granted: "Motion permission granted.",
  denied: "Motion permission was declined. Enable it in your browser settings to use shake detection.",
};

export function MonitoringPanel({ className }: { className?: string }) {
  const { settings, updateSettings, monitoring, demoMode } = useEmergency();
  const enabled = settings.monitoringEnabled;

  const toggle = async () => {
    if (!enabled && monitoring.permission === "prompt" && monitoring.supported) {
      // iOS requires the request to come from this user gesture.
      await monitoring.requestPermission();
    }
    updateSettings({ monitoringEnabled: !enabled });
  };

  return (
    <div className={cn("rounded-3xl border border-line bg-white/80 p-5 backdrop-blur-md", className)}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
            <Activity className="h-5 w-5 text-crimson" aria-hidden />
            Sensor detection
          </h3>
          <p className="mt-1 text-sm text-content-secondary">
            Detects a deliberate shake, and estimates whether an impact looks like a possible accident.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Toggle sensor monitoring"
          onClick={() => void toggle()}
          className={cn(
            "relative h-7 w-12 shrink-0 rounded-full transition-colors duration-300",
            enabled ? "bg-crimson" : "bg-line",
          )}
        >
          <span
            className={cn(
              "absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all duration-300",
              enabled ? "left-6" : "left-1",
            )}
          />
        </button>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
        <span className="chip">
          <Smartphone className="h-3.5 w-3.5" aria-hidden />
          {monitoring.supported ? "Sensor available" : "No sensor"}
        </span>
        <span className="chip">
          <ShieldAlert className="h-3.5 w-3.5" aria-hidden />
          {monitoring.status === "calibrating"
            ? "Calibrating…"
            : monitoring.status === "monitoring"
              ? "Monitoring"
              : "Not monitoring"}
        </span>
        {monitoring.status === "monitoring" && (
          <span className="chip">
            <Gauge className="h-3.5 w-3.5" aria-hidden />
            |a| {monitoring.magnitude.toFixed(1)} m/s² · rest {monitoring.gravity.toFixed(1)}
          </span>
        )}
      </div>

      <p className="mt-3 text-xs text-content-secondary">{PERMISSION_COPY[monitoring.permission]}</p>

      <div className="mt-5 space-y-5">
        <SensitivitySlider
          label="Shake sensitivity"
          value={settings.shakeSensitivity}
          onChange={(shakeSensitivity) => updateSettings({ shakeSensitivity })}
          hint="Higher catches lighter shakes but may trigger more easily."
        />
        <SensitivitySlider
          label="Accident sensitivity"
          value={settings.accidentSensitivity}
          onChange={(accidentSensitivity) => updateSettings({ accidentSensitivity })}
          hint="Higher lowers the impact needed to raise a possible-accident alert."
        />
      </div>

      <button type="button" onClick={monitoring.calibrate} className="btn-secondary mt-5 w-full sm:w-auto">
        <Sparkles className="h-4 w-4" aria-hidden />
        Recalibrate to this device
      </button>

      <div className="mt-5 flex items-start gap-3 rounded-2xl border border-line bg-blush-soft p-4 text-xs leading-relaxed text-content-secondary">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-crimson" aria-hidden />
        <p>
          Detection only runs while this page is open on screen. Once the tab is closed, the phone is locked or the
          browser is in the background, the browser stops sensors — the web app cannot monitor in the background.
          {demoMode && " Demo mode is on, so monitoring is paused and no real alert can be raised."}
        </p>
      </div>
    </div>
  );
}

function SensitivitySlider({
  label,
  value,
  onChange,
  hint,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  hint: string;
}) {
  return (
    <label className="block">
      <span className="flex items-center justify-between text-sm font-medium text-content-primary">
        {label}
        <span className="font-manrope text-xs text-content-secondary">{value}/10</span>
      </span>
      <input
        type="range"
        min={1}
        max={10}
        step={1}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="mt-2 w-full accent-crimson"
      />
      <span className="mt-1 block text-xs text-content-secondary">{hint}</span>
    </label>
  );
}
