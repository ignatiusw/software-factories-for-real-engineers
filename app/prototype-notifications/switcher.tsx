// PROTOTYPE. Floating bar: flips variants and says what each one is testing.
import { useCallback, useEffect } from "react";
import { useFetcher, useSearchParams } from "react-router";

const VARIANTS = {
  A: { name: "Logo bell, popover", rule: "Opening clears the badge. Clicking one reads it." },
  B: { name: "Top bar bell, side panel", rule: "Opening changes nothing. Click one, or its tick, to read it." },
  C: { name: "Nav row, full page", rule: "Opening the page reads everything." },
};
export type Variant = keyof typeof VARIANTS;
const KEYS: Variant[] = ["A", "B", "C"];
export const toVariant = (value: string | null | undefined): Variant =>
  KEYS.find((k) => k === value) ?? "A";

export function PrototypeSwitcher({ current }: { current: Variant }) {
  const [, setParams] = useSearchParams();
  const fetcher = useFetcher();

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
  const button = "rounded bg-fuchsia-900/60 px-2 py-0.5 hover:bg-fuchsia-900 disabled:opacity-50";
  return (
    <div className="fixed bottom-4 left-1/2 z-[1000] w-max -translate-x-1/2 rounded-2xl bg-fuchsia-700 px-4 py-2 text-white shadow-xl">
      <div className="flex items-center justify-center gap-4 text-sm font-semibold">
        <button aria-label="Previous variant" onClick={() => move(-1)}>←</button>
        <span>{current} ({VARIANTS[current].name})</span>
        <button aria-label="Next variant" onClick={() => move(1)}>→</button>
      </div>
      <div className="mt-1 text-center text-xs text-fuchsia-100">{VARIANTS[current].rule}</div>
      <div className="mt-1.5 flex justify-center gap-2 text-xs">
        <button
          className={button}
          disabled={fetcher.state !== "idle"}
          onClick={() => fetcher.submit(null, { method: "post", action: "/api/prototype-notifications" })}
        >
          Send me one
        </button>
        <button className={button} onClick={() => window.dispatchEvent(new Event("prototype:unread"))}>
          Make 3 unread
        </button>
      </div>
    </div>
  );
}
