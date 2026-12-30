import { useId, useLayoutEffect, useRef, type ButtonHTMLAttributes, type ReactNode, type Ref } from "react";
import type { ChatTopic } from "../../../shared/conversations";
import { chatTopics } from "../../../shared/conversations";
import { Icon, TopicIcon, type IconName } from "./icons";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "outline" | "ghost" | "danger";
  icon?: IconName;
  ref?: Ref<HTMLButtonElement>;
};

export function Button({ variant = "primary", icon, children, className = "", type = "button", ...props }: ButtonProps) {
  return <button type={type} className={`button ${className}`} data-variant={variant} data-icon-only={icon && !children || undefined} {...props}>
    {icon && <Icon name={icon} />}{children}
  </button>;
}

export function AppMark() {
  return <span className="app-mark"><Icon name="home" /></span>;
}

export function AccountButton({ name, expanded = false, onClick }: { name: string; expanded?: boolean; onClick(): void }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => [...part][0]).join("").toLocaleUpperCase("it") || "?";
  return <Button className="account-button" variant="ghost" aria-label={`${initials} · Account di ${name}`}
    aria-haspopup="dialog" aria-expanded={expanded} onClick={onClick}><span className="avatar" aria-hidden="true">{initials}</span></Button>;
}

export function ScreenHeader({ title, headingRef, children }: {
  title: string;
  headingRef?: Ref<HTMLHeadingElement>;
  children?: ReactNode;
}) {
  return <header className="screen-heading">
    <h1 className="type-section" tabIndex={headingRef ? -1 : undefined} ref={headingRef}>{title}</h1>
    {children}
  </header>;
}

export function SessionRow({ title, topic, detail, selected, onClick }: {
  title: string;
  topic: ChatTopic;
  detail?: string;
  selected?: boolean;
  onClick(): void;
}) {
  return <button className="session-row" type="button" aria-current={selected ? "true" : undefined} onClick={onClick}>
    <TopicIcon topic={topic} />
    <span className="session-label">{title}{detail && <small className="type-caption muted">{detail}</small>}</span>
  </button>;
}

export function Composer({ value, onChange, onSend, onSettings, account, sending = false, blocked = false, sendBlocked = false, descriptionId }: {
  value: string;
  onChange(value: string): void;
  onSend(): void;
  onSettings?(): void;
  account: ReactNode;
  sending?: boolean;
  blocked?: boolean;
  sendBlocked?: boolean;
  descriptionId?: string;
}) {
  const id = useId();
  return <div className="composer">
    <form className="composer-field" onSubmit={(event) => {
      event.preventDefault();
      if (value.trim() && !sending && !blocked && !sendBlocked) onSend();
    }}>
      <div className="composer-input">
        <label htmlFor={id}><span className="sr-only">Scrivi un messaggio</span></label>
        <div className="composer-text">
          <div className="composer-text-sizer" aria-hidden="true">{value}{"\u200b"}</div>
          <textarea id={id} rows={1} placeholder="Scrivi…" maxLength={2000} aria-describedby={descriptionId}
            value={value} onChange={(event) => onChange(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }} readOnly={sending} />
        </div>
      </div>
      <div className="composer-actions">
        {onSettings && <Button variant="ghost" icon="settings" aria-label="Impostazioni chat"
          aria-haspopup="dialog" disabled={sending || blocked} onClick={onSettings} />}
        <Button type="submit" className={sending ? "sending" : undefined} icon={sending ? "spinner" : "send"}
          variant={sending || value.trim() ? "primary" : "outline"} aria-label={sending ? "Invio in corso" : "Invia messaggio"}
          disabled={sending || blocked || sendBlocked || !value.trim()} />
      </div>
    </form>
    {account}
  </div>;
}

export function Bubble({ speaker, children, label }: {
  speaker: "user" | "assistant";
  children: ReactNode;
  label?: string;
}) {
  return <div className="bubble" data-speaker={speaker}>
    {speaker === "assistant" && <Icon name="spark" />}
    <p>{label && <span className="sr-only">{label}: </span>}{children}</p>
  </div>;
}

export type Tone = "success" | "warning" | "error";
export function Notice({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <div className="notice" data-tone={tone} role={tone === "error" ? "alert" : "status"}>
    <Icon name={tone} /><span>{children}</span>
  </div>;
}

export function CountdownToast({ children, tone = "success", announce = true, onDismiss }: {
  children: string;
  tone?: Tone;
  announce?: boolean;
  onDismiss(): void;
}) {
  return <div className="countdown-toast" data-tone={tone}>
    {announce && <span className="sr-only" role="status">{children}</span>}
    <button className="notice" data-tone={tone} type="button" aria-label={`${children} · Chiudi notifica`} onClick={onDismiss}>
      <Icon name={tone} />{children}
    </button>
    <span className="countdown-track" aria-hidden="true"><span onAnimationEnd={onDismiss} /></span>
  </div>;
}

export function Modal({ title, children, variant = "center", busy = false, onDismiss }: {
  title: string;
  children: ReactNode;
  variant?: "center" | "account";
  busy?: boolean;
  onDismiss(): void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { dialog?.close(); };
  }, []);

  return <dialog ref={ref} className="modal" data-placement={variant} aria-labelledby={id}
    onCancel={(event) => { event.preventDefault(); if (!busy) onDismiss(); }}
    onKeyDown={(event) => {
      if (event.key !== "Tab") return;
      const controls = [...event.currentTarget.querySelectorAll<HTMLElement>(
        ':is(button, input, select, textarea, a[href]):not(:disabled):not([tabindex="-1"])',
      )].filter((control) => control.getClientRects().length);
      const first = controls[0];
      const last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }}
    onClick={(event) => { if (!busy && event.target === event.currentTarget) onDismiss(); }}>
    <div className="modal-content">
      {variant === "account" ? <h2 id={id} className="sr-only">{title}</h2> :
        <header className="modal-heading">
          <h2 id={id} className="type-section">{title}</h2>
          <Button variant="ghost" icon="close" aria-label="Chiudi" disabled={busy} onClick={onDismiss} />
        </header>}
      {children}
    </div>
  </dialog>;
}

export function ActionRow({ icon, children, danger, next, disabled, onClick }: {
  icon: IconName;
  children: ReactNode;
  danger?: boolean;
  next?: boolean;
  disabled?: boolean;
  onClick(): void;
}) {
  return <Button className="action-row" variant="ghost" icon={icon} data-danger={danger || undefined}
    disabled={disabled} onClick={onClick}><span>{children}</span>{next && <Icon name="next" />}</Button>;
}

const topicLabels: Record<ChatTopic, string> = {
  lists: "Liste",
  plans: "Piani",
  recipes: "Ricette",
  ideas: "Idee",
};

export function TopicPicker({ value, onChange, disabled }: { value: ChatTopic; onChange(value: ChatTopic): void; disabled?: boolean }) {
  const id = useId();
  return <fieldset className="field" disabled={disabled}>
    <legend>Categoria</legend>
    <div className="topic-options">
      {chatTopics.map((topic) => <label className="topic-option" key={topic}>
        <input className="sr-only" type="radio" name={id} value={topic} checked={value === topic}
          onChange={() => onChange(topic)} />
        <TopicIcon topic={topic} />{topicLabels[topic]}
      </label>)}
    </div>
  </fieldset>;
}
