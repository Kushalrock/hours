// Settings › Server: which server this device talks to, sync status and the app version.

import { useAuth } from "../../app/auth.tsx";
import { useUI } from "../../app/ui.tsx";
import { store, useStoreVersion } from "../../data/store.ts";
import { refreshAll } from "../../data/refresh.ts";
import pkg from "../../../package.json";
import { Group, Row, SectionHead, agoText, useSyncState } from "./parts.tsx";

const STATUS: Record<string, string> = {
  idle: "Up to date",
  syncing: "Syncing now",
  offline: "Offline. Changes are kept on this device and sent when the server is back.",
  error: "The last sync didn’t finish. Hours will try again shortly.",
};

export function ServerSection() {
  const { session } = useAuth();
  const { now } = useUI();
  const { status, lastSynced } = useSyncState();
  useStoreVersion();
  const pending = store.meta.outbox.length;
  const server = session?.server || window.location.origin;
  return (
    <>
      <SectionHead title="Server" intro="Hours keeps a full copy on this device and syncs it with your own server." />
      <Group label="Connection">
        <Row title="Server" hint="Where your data lives">
          <span style={{ fontSize: 15, overflowWrap: "anywhere" }}>{server}</span>
        </Row>
        <Row title="Sync" hint={STATUS[status]}>
          <span className="quiet" style={{ fontSize: 14 }}>
            {agoText(lastSynced, now)}
            &nbsp;·&nbsp;
            <button type="button" className="link-btn" style={{ color: "var(--text)", minHeight: 44 }} onClick={() => void refreshAll()}>Sync now</button>
          </span>
        </Row>
        <Row title="Waiting to send" hint="Changes made on this device not yet on the server" last>
          <span style={{ fontSize: 15 }} className="tabular">{pending === 0 ? "Nothing" : pending === 1 ? "One change" : `${pending} changes`}</span>
        </Row>
      </Group>
      <Group label="About">
        <Row title="Hours" hint="App version on this device" last>
          <span style={{ fontSize: 15 }} className="tabular">{pkg.version}</span>
        </Row>
      </Group>
    </>
  );
}
