// PROTOTYPE. Floating bar: flips variants and shows what each one cost on this page load.
import { useCallback, useEffect } from "react";
import { useSearchParams } from "react-router";

const NAMES = {
  A: "Build: our table, our list",
  B: "Buy: Knock's bell and feed",
  C: "Mix: Knock's feed, our list",
};
export type Variant = keyof typeof NAMES;
const KEYS: Variant[] = ["A", "B", "C"];
export const toVariant = (value: string | null | undefined): Variant =>
  KEYS.find((k) => k === value) ?? "A";

export function PrototypeSwitcher({
  current,
  readMs,
  lastSend,
}: {
  current: Variant;
  readMs: number;
  lastSend: { at: string; summary: string } | null;
}) {
  const [, setParams] = useSearchParams();

  // Remembered in a cookie so the variant survives clicking around the app.
  useEffect(() => {
    document.cookie = `prototype_variant=${current}; path=/`;
  }, [current]);

  const move = useCallback(
    (step: number) => {
      const next = KEYS[(KEYS.indexOf(current) + step + KEYS.length) % KEYS.length];
      setParams((p) => (p.set("variant", next), p), { replace: true, preventScrollReset: true });
    },
    [current, setParams]
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const el = event.target;
      if (el instanceof HTMLElement && el.closest("input,textarea,select,[contenteditable]")) return;
      if (event.key === "ArrowLeft") move(-1);
      if (event.key === "ArrowRight") move(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [move]);

  if (!import.meta.env.DEV) return null;

  return (
    <div className="fixed bottom-4 left-1/2 z-[1000] w-max max-w-[60vw] -translate-x-1/2 rounded-2xl bg-fuchsia-700 px-4 py-2 text-white shadow-xl">
      <div className="flex items-center justify-center gap-4 text-sm font-semibold">
        <button aria-label="Previous variant" onClick={() => move(-1)}>←</button>
        <span>{current} ({NAMES[current]})</span>
        <button aria-label="Next variant" onClick={() => move(1)}>→</button>
      </div>
      <div className="mt-1 text-center text-xs text-fuchsia-100">
        Feed read on the server: {current === "B" ? "none, the browser fetches it" : `${readMs.toFixed(1)}ms`}
        {lastSend && <> · Last Reply {lastSend.summary}</>}
      </div>
    </div>
  );
}
