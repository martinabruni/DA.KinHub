import type { ChatProgress } from "../../shared/chat-events";
import { messages } from "../../shared/i18n";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Flow } from "@/design-system/flow";
import { Text } from "@/design-system/typography";

export type Turn = {
  id: number;
  question: string;
  progress: ChatProgress[];
  state: "pending" | "complete" | "error";
  text: string;
};

function progressLabel(progress: ChatProgress) {
  const { activity } = messages;
  return progress.stage === "tool"
    ? activity.toolCall(activity.toolNames[progress.tool])
    : activity[progress.stage];
}

export function ActivityTrace({ turn }: { turn: Turn }) {
  return <Flow asChild gap="sm">
    <ol className="activity-trace">
      {turn.progress.map((step, index) => {
        const active = turn.state === "pending" && index === turn.progress.length - 1;
        return <li key={index} aria-current={active ? "step" : undefined}>
          <Text as="span" variant="trace">{progressLabel(step)}</Text>
        </li>;
      })}
    </ol>
  </Flow>;
}

export function TurnActivity({ turn }: { turn: Turn }) {
  const current = turn.progress.at(-1);
  if (!current) return null;
  const label = turn.state === "pending" ? progressLabel(current) : messages.ui.activity;
  return <Collapsible className="turn-activity">
    <CollapsibleTrigger asChild>
      <Button variant="ghost" size="sm" className="group max-w-full" title={label}>
        <ChevronRight className="transition-transform group-data-[state=open]:rotate-90 motion-reduce:transition-none" aria-hidden="true" />
        <span className="truncate">{label}</span>
      </Button>
    </CollapsibleTrigger>
    <CollapsibleContent className="pt-2">
      <ActivityTrace turn={turn} />
    </CollapsibleContent>
  </Collapsible>;
}
