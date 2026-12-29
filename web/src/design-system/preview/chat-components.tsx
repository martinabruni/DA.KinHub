import { LockKeyhole, Send, Sparkles, UsersRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { chatTopics, people, recipients, type DemoChat, type Message, type Person } from "./chat-demo";

const hair: Record<Person, string> = {
  ada: "M7 18C3 9 10 4 16 4c7 0 11 5 10 12l-3 5-1-9c-5 2-8 1-10-2l-1 8Z",
  milo: "M7 17C4 11 7 6 12 7c1-5 7-5 9-1 5 0 7 5 5 11l-3 3-1-8c-3 2-8 2-12 0l-1 6Z",
  nora: "M6 22V15C5 8 9 3 16 3s12 6 11 12v8h-5V12c-3 2-8 1-10-2l-2 12Z",
  leo: "M7 16C6 8 9 5 16 5c4 0 9 2 10 7l-4 3-1-4-10 2-1 6Z",
};

export function Avatar({ person }: { person: Person }) {
  return <svg className="ds-avatar" data-person={person} aria-hidden="true" viewBox="0 0 32 32">
    <path d="M4 32c1-7 6-10 12-10s11 3 12 10" fill="var(--avatar-shirt)" />
    <circle cx="16" cy="15.5" r="8" fill="var(--avatar-skin)" />
    <path d={hair[person]} fill="var(--avatar-hair)" />
    <path d="M13 16v.2m6-.2v.2m-5.3 3.2c1.4 1.7 3.2 1.7 4.6 0" fill="none" stroke="#382243" strokeWidth="1.25" strokeLinecap="round" />
  </svg>;
}

export function KinMark() {
  return <svg className="ds-mark" viewBox="0 0 36 36" aria-hidden="true">
    <rect width="36" height="36" rx="12" fill="currentColor" />
    <path d="M10.5 11.5v13m8-13-7.5 7 8 6m5.5-12-.7 5.2m-2.2-3.1 5.5.7" fill="none" stroke="white" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

export function Account() {
  return <div className="ds-account">
    <Avatar person="ada" />
    <span><strong>{people.ada.name}</strong><small>Account attivo</small></span>
  </div>;
}

export function Audience({ chat, compact = false }: { chat: DemoChat; compact?: boolean }) {
  const members = recipients(chat);
  if (!members.length) {
    return <span className="ds-audience" data-private="true">
      <LockKeyhole aria-hidden="true" />{compact ? "Privata" : "Privata · Solo tu"}
    </span>;
  }
  const names = new Intl.ListFormat("it").format(members.map((member) => people[member].shortName));
  return <span className="ds-audience">
    {compact
      ? <UsersRound aria-hidden="true" />
      : <span className="ds-avatar-stack">{members.map((person) => <Avatar key={person} person={person} />)}</span>}
    Condivisa con {names}
  </span>;
}

export function TopicIcon({ topic }: { topic: DemoChat["topic"] }) {
  const { Icon, color } = chatTopics[topic];
  return <span className="ds-topic" data-color={color}><Icon aria-hidden="true" /></span>;
}

export function ChatMessage({ message }: { message: Message }) {
  const { author } = message;
  return <div className="ds-message" data-author={message.author}>
    {author !== "you" && (author === "assistant"
      ? <span className="ds-assistant"><Sparkles aria-hidden="true" /></span>
      : <Avatar person={author} />)}
    <div className="ds-message-body">
      <strong>{author === "assistant" ? "KinHub" : author === "you" ? "Tu" : people[author].shortName}</strong>
      <p>{message.text}</p>
    </div>
  </div>;
}

export function SendButton({ disabled = false }: { disabled?: boolean }) {
  return <Button className="ds-button ds-send" layout="icon" type="submit" disabled={disabled}
    aria-label="Invia messaggio" title="Invia messaggio">
    <Send aria-hidden="true" />
  </Button>;
}
