import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { useGT, useLocale, useMessages } from "gt-react";

import { formatContextWindowTokens } from "~/lib/contextWindow";
import { cn } from "~/lib/utils";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { formatContextWindowCompactionMessage } from "./compaction.logic";
import { ComposerControl, type ComposerControlSize } from "./ComposerControl";
import { composerFloatingLayerProps } from "./composerEventScope";
import { contextRemainingPercent } from "./ModelUsageStatus.logic";
import { limitTone } from "./ThreadDetailsUsage.logic";
import { useComposerMenuState } from "./useComposerMenuState";

const PERCENT_MAX = 100;
const RING_VIEWBOX = "0 0 16 16";
const RING_CENTER = 8;
const RING_RADIUS = 5.5;
const RING_STROKE_WIDTH = 1.75;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const RING_START_ROTATION = `rotate(-90 ${RING_CENTER} ${RING_CENTER})`;

export interface ComposerContextStatusProps {
  readonly context: ContextWindowSnapshot | null;
  readonly modelName: string | null;
  readonly size: ComposerControlSize;
  readonly hidden?: boolean;
}

function triggerToneClassName(tone: ReturnType<typeof limitTone>): string {
  if (tone === "error") {
    return "bg-error-surface text-error-foreground hover:bg-error-surface/80";
  }
  if (tone === "warning") {
    return "bg-warning-surface text-warning-foreground hover:bg-warning-surface/80";
  }
  return "text-muted-foreground hover:text-foreground";
}

function valueToneClassName(tone: ReturnType<typeof limitTone>): string {
  if (tone === "error") return "text-error-foreground";
  if (tone === "warning") return "text-warning-foreground";
  return "text-foreground";
}

function barToneClassName(tone: ReturnType<typeof limitTone>): string {
  if (tone === "error") return "bg-error";
  if (tone === "warning") return "bg-warning";
  return "bg-foreground/70";
}

function ContextRing({
  remaining,
  size,
}: {
  readonly remaining: number;
  readonly size: ComposerControlSize;
}) {
  const dashOffset = RING_CIRCUMFERENCE * (1 - remaining / PERCENT_MAX);
  return (
    <svg
      aria-hidden="true"
      viewBox={RING_VIEWBOX}
      data-composer-control-icon
      className={cn("shrink-0 text-current", size === "xs" ? "size-3" : "size-3.5")}
    >
      <circle
        cx={RING_CENTER}
        cy={RING_CENTER}
        r={RING_RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth={RING_STROKE_WIDTH}
        className="opacity-25"
      />
      {remaining > 0 ? (
        <circle
          cx={RING_CENTER}
          cy={RING_CENTER}
          r={RING_RADIUS}
          fill="none"
          stroke="currentColor"
          strokeWidth={RING_STROKE_WIDTH}
          strokeLinecap="round"
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={dashOffset}
          transform={RING_START_ROTATION}
        />
      ) : null}
    </svg>
  );
}

function ContextTokenBreakdown({
  usedTokens,
  remainingTokens,
  maxTokens,
}: {
  readonly usedTokens: number;
  readonly remainingTokens: number;
  readonly maxTokens: number;
}) {
  const gt = useGT();
  return (
    <dl className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <dt className="text-muted-foreground">
          {gt("Used", { $context: "context window token breakdown" })}
        </dt>
        <dd className="tabular-nums text-foreground">{formatContextWindowTokens(usedTokens)}</dd>
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <dt className="text-muted-foreground">
          {gt("Remaining", { $context: "context window token breakdown" })}
        </dt>
        <dd className="tabular-nums text-foreground">
          {formatContextWindowTokens(remainingTokens)}
        </dd>
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <dt className="text-muted-foreground">
          {gt("Limit", { $context: "context window token breakdown" })}
        </dt>
        <dd className="tabular-nums text-foreground">{formatContextWindowTokens(maxTokens)}</dd>
      </div>
    </dl>
  );
}

function ContextPopupBody({
  context,
  remaining,
  modelName,
}: {
  readonly context: ContextWindowSnapshot;
  readonly remaining: number;
  readonly modelName: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const tone = limitTone(remaining);
  const maxTokens = context.maxTokens ?? 0;
  const remainingTokens = context.remainingTokens ?? Math.max(0, maxTokens - context.usedTokens);
  const threshold =
    context.autoCompactThreshold != null && context.autoCompactThreshold > 0
      ? context.autoCompactThreshold
      : null;

  return (
    <div className="grid gap-3 text-xs">
      <div className="flex items-baseline justify-between gap-2">
        <PopoverTitle>{gt("Context window")}</PopoverTitle>
        <span className={cn("shrink-0 font-medium tabular-nums", valueToneClassName(tone))}>
          {gt("{left}% left", { left: remaining })}
        </span>
      </div>
      <div
        role="meter"
        aria-label={gt("Context window remaining")}
        aria-valuemin={0}
        aria-valuemax={PERCENT_MAX}
        aria-valuenow={remaining}
        className="h-1.5 overflow-hidden rounded-full bg-muted-foreground/25"
      >
        <div
          className={cn("h-full rounded-full", barToneClassName(tone))}
          style={{ width: `${remaining}%` }}
        />
      </div>
      <ContextTokenBreakdown
        usedTokens={context.usedTokens}
        remainingTokens={remainingTokens}
        maxTokens={maxTokens}
      />
      {threshold !== null || context.compactsAutomatically ? (
        <p className="text-muted-foreground">
          {formatContextWindowCompactionMessage(threshold, m, locale)}
        </p>
      ) : null}
      {modelName ? (
        <div className="flex items-baseline justify-between gap-2 border-t pt-2.5 text-muted-foreground">
          <span className="shrink-0">
            {gt("Model", { $context: "context window active model label" })}
          </span>
          <span className="min-w-0 truncate text-foreground">{modelName}</span>
        </div>
      ) : null}
    </div>
  );
}

export function ComposerContextStatus({
  context,
  modelName,
  size,
  hidden = false,
}: ComposerContextStatusProps) {
  const gt = useGT();
  const remaining = contextRemainingPercent(context);
  const unavailable = context === null || remaining === null || !context.maxTokens;
  const [open, setOpen] = useComposerMenuState(hidden || unavailable);
  if (unavailable) return null;

  const tone = limitTone(remaining);
  const triggerLabel = gt("Context window: {left}% left ({used} of {max} tokens)", {
    left: remaining,
    used: formatContextWindowTokens(context.usedTokens),
    max: formatContextWindowTokens(context.maxTokens),
  });

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <ComposerControl
            size={size}
            data-composer-context-status="true"
            className={cn("shrink-0 tabular-nums", triggerToneClassName(tone))}
          />
        }
        aria-label={triggerLabel}
        title={triggerLabel}
      >
        <ContextRing remaining={remaining} size={size} />
        <span>{remaining}%</span>
      </PopoverTrigger>
      <PopoverPopup
        {...composerFloatingLayerProps}
        side="top"
        align="end"
        width="sm"
        aria-label={gt("Context window")}
      >
        {open ? (
          <ContextPopupBody context={context} remaining={remaining} modelName={modelName} />
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}
