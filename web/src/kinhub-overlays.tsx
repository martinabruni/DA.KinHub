import { useId, type FormEvent } from "react";
import type { ChatPerson, ChatTopic } from "../../shared/conversations";
import { ActionRow, Button, Modal, Notice, TopicPicker } from "./design-system/components";
import { ThemePicker, useQuickTheme } from "./theme";

export type ChatSettings = { title: string; topic: ChatTopic };

export function AccountMenu({ name, onDismiss, onSignOut, onSettings }: {
  name: string;
  onDismiss(): void;
  onSignOut(): void;
  onSettings(): void;
}) {
  const quickTheme = useQuickTheme();
  return <Modal title={`Account di ${name}`} variant="account" onDismiss={onDismiss}>
    <ActionRow icon="logout" danger onClick={onSignOut}>Logout</ActionRow>
    <ActionRow icon="settings" onClick={onSettings}>Impostazioni</ActionRow>
    <ActionRow icon={quickTheme.scheme === "dark" ? "moon" : "sun"} onClick={() => {
      quickTheme.apply();
      onDismiss();
    }}>Tema {quickTheme.label.toLocaleLowerCase("it")}</ActionRow>
  </Modal>;
}

export function AccountSettings({ name, onDismiss }: { name: string; onDismiss(): void }) {
  return <Modal title="Impostazioni account" onDismiss={onDismiss}>
    <p>{name}</p>
    <ThemePicker />
  </Modal>;
}

export function SettingsForm({ value, onChange, onShare, onDelete, onSave, busy, error }: {
  value: ChatSettings;
  onChange(value: ChatSettings): void;
  onShare?(): void;
  onDelete?(): void;
  onSave(event: FormEvent<HTMLFormElement>): void;
  busy?: boolean;
  error?: string;
}) {
  const errorId = useId();
  return <form className="modal-form" onSubmit={onSave}>
    <label className="field">Titolo
      <input name="title" value={value.title} maxLength={60} required disabled={busy}
        onChange={(event) => onChange({ ...value, title: event.currentTarget.value })}
        aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} />
    </label>
    <TopicPicker value={value.topic} disabled={busy} onChange={(topic) => onChange({ ...value, topic })} />
    {onShare && onDelete && <div className="management">
      <ActionRow icon="share" next disabled={busy} onClick={onShare}>Condividi</ActionRow>
      <ActionRow icon="trash" danger disabled={busy} onClick={onDelete}>Elimina chat</ActionRow>
    </div>}
    {error && <div id={errorId}><Notice tone="error">{error}</Notice></div>}
    <Button type="submit" disabled={busy}>{busy ? "Salvataggio…" : "Salva"}</Button>
  </form>;
}

export function ShareForm({ title, members, recipients, onChange, onBack, onSave, busy, error }: {
  title: string;
  members: ChatPerson[];
  recipients: string[];
  onChange(value: string[]): void;
  onBack(): void;
  onSave(event: FormEvent<HTMLFormElement>): void;
  busy: boolean;
  error: string;
}) {
  return <form className="modal-form" onSubmit={onSave}>
    <p>Scegli chi può leggere tutta la cronologia di «{title}».</p>
    <fieldset className="field" disabled={busy}>
      <legend>Membri della famiglia</legend>
      {members.length ? members.map(({ id, name }) => <label className="sharing-row" key={id}>
        <span>{name}<small className="type-caption muted">Può leggere</small></span>
        <input type="checkbox" checked={recipients.includes(id)} onChange={(event) => onChange(
          event.currentTarget.checked ? [...recipients, id] : recipients.filter((recipient) => recipient !== id),
        )} />
      </label>) : <p className="type-body muted">Non ci sono membri disponibili con cui condividere questa chat.</p>}
    </fieldset>
    {error && <Notice tone="error">{error}</Notice>}
    <div className="form-actions">
      <Button variant="outline" disabled={busy} onClick={onBack}>Annulla</Button>
      <Button type="submit" disabled={busy}>{busy ? "Salvataggio…" : "Salva"}</Button>
    </div>
  </form>;
}

export function DeleteForm({ title, onBack, onSave, busy, error }: {
  title: string;
  onBack(): void;
  onSave(event: FormEvent<HTMLFormElement>): void;
  busy: boolean;
  error: string;
}) {
  return <form className="modal-form" onSubmit={onSave}>
    <p>«{title}» e i suoi messaggi verranno eliminati. Non puoi annullare questa azione.</p>
    {error && <Notice tone="error">{error}</Notice>}
    <div className="form-actions">
      <Button variant="outline" disabled={busy} onClick={onBack}>Annulla</Button>
      <Button variant="danger" type="submit" disabled={busy}>{busy ? "Eliminazione…" : "Elimina chat"}</Button>
    </div>
  </form>;
}
