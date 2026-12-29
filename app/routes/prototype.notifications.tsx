// PROTOTYPE, variant C: the page the nav row opens. knock-app.tsx fills the slot.
import { useOutletContext } from "react-router";

export default function PrototypeNotificationsPage() {
  const { setPageSlot, variant } = useOutletContext<{
    setPageSlot: (el: HTMLElement | null) => void;
    variant: string;
  }>();
  return (
    <div className="mx-auto max-w-3xl p-6 pb-32 lg:p-8 lg:pb-32">
      <h1 className="mb-6 text-3xl font-bold">Notifications</h1>
      {variant !== "C" && <p className="text-muted-foreground">Only variant C has this page.</p>}
      <div ref={setPageSlot} />
    </div>
  );
}
