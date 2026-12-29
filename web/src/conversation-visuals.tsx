import { CalendarDays, Lightbulb, ListTodo, Soup } from "lucide-react";
import type { ChatTopic } from "../../shared/conversations";

const icons = {
  lists: { Icon: ListTodo, color: "peach" },
  plans: { Icon: CalendarDays, color: "lime" },
  recipes: { Icon: Soup, color: "pink" },
  ideas: { Icon: Lightbulb, color: "lilac" },
} satisfies Record<ChatTopic, { Icon: typeof ListTodo; color: string }>;

export function TopicIcon({ topic }: { topic: ChatTopic }) {
  const { Icon, color } = icons[topic];
  return <span className="conversation-topic" data-color={color}><Icon aria-hidden="true" /></span>;
}
