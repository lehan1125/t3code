import { AuthOrchestrationReadScope, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import { useState } from "react";

import { useEnvironmentScope } from "~/state/session";
import { CollapsedStatusMenu } from "./ChatHeaderStatusMenu";
import { ModelUsageStatusControl, useModelUsageData } from "./ModelUsageStatus";
import { ServerStatusControl, type ServerStatusData, useServerStatusData } from "./ServerStatus";
import type { ThreadDetailsUsageInput } from "./ThreadDetailsUsage";

export interface ChatHeaderStatusProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly modelUsage: ThreadDetailsUsageInput;
  readonly collapsed: boolean;
}

function ChatHeaderStatusContent({
  environmentId,
  threadId,
  modelUsage,
  collapsed,
  serverData,
  onStandaloneServerOpenChange,
  onMenuServerOpenChange,
}: ChatHeaderStatusProps & {
  readonly serverData: ServerStatusData | null;
  readonly onStandaloneServerOpenChange: (open: boolean) => void;
  readonly onMenuServerOpenChange: (open: boolean) => void;
}) {
  const usageData = useModelUsageData(modelUsage);
  const threadKey = JSON.stringify([environmentId, threadId]);
  if (collapsed) {
    return (
      <div className="flex shrink-0 items-center">
        <CollapsedStatusMenu
          key={threadKey}
          environmentId={environmentId}
          model={modelUsage.model}
          usageData={usageData}
          serverData={serverData}
          onServerDetailOpenChange={onMenuServerOpenChange}
        />
      </div>
    );
  }
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <ModelUsageStatusControl
        key={threadKey}
        environmentId={environmentId}
        model={modelUsage.model}
        data={usageData}
      />
      {serverData !== null ? (
        <ServerStatusControl data={serverData} onOpenChange={onStandaloneServerOpenChange} />
      ) : null}
    </div>
  );
}

function ChatHeaderStatusWithServer(props: ChatHeaderStatusProps) {
  const [standalonePolling, setStandalonePolling] = useState<{
    readonly collapsed: boolean;
    readonly active: boolean;
  }>({ collapsed: props.collapsed, active: false });
  if (standalonePolling.collapsed !== props.collapsed) {
    setStandalonePolling({ collapsed: props.collapsed, active: false });
  }
  const [menuPolling, setMenuPolling] = useState<{
    readonly collapsed: boolean;
    readonly threadId: ThreadId;
    readonly active: boolean;
  }>({ collapsed: props.collapsed, threadId: props.threadId, active: false });
  if (menuPolling.collapsed !== props.collapsed || menuPolling.threadId !== props.threadId) {
    setMenuPolling({ collapsed: props.collapsed, threadId: props.threadId, active: false });
  }
  const fastRefresh = props.collapsed
    ? menuPolling.collapsed === props.collapsed &&
      menuPolling.threadId === props.threadId &&
      menuPolling.active
    : standalonePolling.collapsed === props.collapsed && standalonePolling.active;
  const serverData = useServerStatusData(props.environmentId, fastRefresh);
  return (
    <ChatHeaderStatusContent
      {...props}
      serverData={serverData}
      onStandaloneServerOpenChange={(active) =>
        setStandalonePolling({ collapsed: props.collapsed, active })
      }
      onMenuServerOpenChange={(active) =>
        setMenuPolling({ collapsed: props.collapsed, threadId: props.threadId, active })
      }
    />
  );
}

const NOOP = () => {};

export function ChatHeaderStatus(props: ChatHeaderStatusProps) {
  const canReadServer = useEnvironmentScope(props.environmentId, AuthOrchestrationReadScope);
  return canReadServer ? (
    <ChatHeaderStatusWithServer key={props.environmentId} {...props} />
  ) : (
    <ChatHeaderStatusContent
      {...props}
      serverData={null}
      onStandaloneServerOpenChange={NOOP}
      onMenuServerOpenChange={NOOP}
    />
  );
}
