// PROTOTYPE, variant B: Knock's own bell and feed. Browser only, so it's lazy-loaded.
import {
  KnockFeedProvider,
  KnockProvider,
  NotificationFeedPopover,
  NotificationIconButton,
} from "@knocklabs/react";
import "@knocklabs/react/dist/index.css";
import "./knock-theme.css";
import { useRef, useState } from "react";
import { useNavigate } from "react-router";

export type KnockBrowserConfig = { apiKey: string; feedId: string; userId: string };

export default function KnockBell({
  config,
  isDark,
}: {
  config: KnockBrowserConfig;
  isDark: boolean;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();

  return (
    <KnockProvider key={config.userId} apiKey={config.apiKey} user={{ id: config.userId }}>
      <KnockFeedProvider feedId={config.feedId} colorMode={isDark ? "dark" : "light"}>
        <NotificationIconButton ref={button} onClick={() => setOpen(!open)} />
        <NotificationFeedPopover
          buttonRef={button}
          isVisible={open}
          onClose={() => setOpen(false)}
          placement="bottom-start"
          onNotificationClick={(item) => {
            setOpen(false);
            const url = item.data?.url;
            if (typeof url === "string") navigate(url);
          }}
        />
      </KnockFeedProvider>
    </KnockProvider>
  );
}
