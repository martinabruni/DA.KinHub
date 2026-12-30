import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import type { ChatSummary } from "../../shared/conversations";
import { messages } from "../../shared/i18n";
import {
  AccountButton, AppMark, Bubble, Button, Composer, CountdownToast, Modal, Notice, ScreenHeader, SessionRow,
} from "./design-system/components";
import { Icon, TopicIcon } from "./design-system/icons";
import { AccountMenu, DeleteForm, SettingsForm, ShareForm, type ChatSettings } from "./kinhub-overlays";
import { useKinHub } from "./use-kinhub";

type Overlay = "account" | "settings" | "share" | "delete";
const { app, ui } = messages;

function audienceLabel(chat: ChatSummary, currentUserId?: string) {
  if (!chat.isOwned) {
    const participants = chat.sharedWith.filter(({ id }) => id !== currentUserId).map(({ shortName }) => shortName);
    return `Da ${chat.owner.shortName}${participants.length ? ` · Con ${new Intl.ListFormat("it").format(participants)}` : ""}`;
  }
  if (chat.isShared && chat.sharedWith.length) {
    return `Condivisa con ${new Intl.ListFormat("it").format(chat.sharedWith.map(({ shortName }) => shortName))}`;
  }
}

export function App() {
  const hub = useKinHub();
  const { account, view, chat, pending, toast } = hub;
  const [overlay, setOverlay] = useState<Overlay>();
  const [settings, setSettings] = useState<ChatSettings>();
  const [recipients, setRecipients] = useState<string[]>([]);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const sessionsHeading = useRef<HTMLHeadingElement>(null);
  const chatHeading = useRef<HTMLHeadingElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const latestFocus = useRef(0);
  const contextNoticeId = useId();

  useEffect(() => {
    if (!account) setOverlay(undefined);
  }, [account]);

  useLayoutEffect(() => {
    if (latestFocus.current === hub.focusVersion) return;
    latestFocus.current = hub.focusVersion;
    stickToBottom.current = true;
    (view.kind === "sessions" ? sessionsHeading : chatHeading).current?.focus({ preventScroll: true });
  }, [hub.focusVersion, view.kind]);

  useLayoutEffect(() => {
    if (transcript.current && stickToBottom.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [chat, view.kind, pending, hub.failures]);

  if (!account) return <main className="sign-in">
    {hub.starting ? <p className="muted" role="status">{ui.loading}</p> : <div className="sign-in-content">
      <AppMark />
      <h1 className="type-title">{app.name}</h1>
      {hub.authError && <Notice tone="error">{hub.authError}</Notice>}
      {hub.auth ? <Button icon="microsoft" disabled={hub.authBusy} onClick={() => void hub.signIn()}>
        {hub.authBusy ? ui.signingIn : ui.entraSignIn}
      </Button> : <Button onClick={() => window.location.reload()}>{ui.reload}</Button>}
    </div>}
  </main>;

  const idle = view.kind === "sessions";
  const name = hub.profile?.user.name ?? account.name;
  const selected = view.kind === "chat" ? hub.chats.find(({ id }) => id === view.id) : undefined;
  const title = view.kind !== "chat" ? hub.draftSettings.title : chat?.title ?? selected?.title ?? ui.chat;
  const writable = view.kind !== "chat" || Boolean(chat?.isOwned);
  const accountButton = <AccountButton name={name} onClick={() => setOverlay("account")} />;

  function closeOverlay() {
    setFormError("");
    setOverlay(undefined);
  }

  function openSettings() {
    const value = view.kind !== "chat" ? hub.draftSettings : chat;
    if (!value) return;
    setSettings({ title: value.title, topic: value.topic });
    setFormError("");
    setOverlay("settings");
  }

  function backToSettings() {
    setFormError("");
    setOverlay("settings");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings || savingRef.current || (overlay !== "settings" && overlay !== "share" && overlay !== "delete")) return;
    savingRef.current = true;
    setSaving(true);
    setFormError("");
    try {
      await hub.save(overlay, settings, recipients);
      closeOverlay();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : messages.clientErrors.request);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function dismissToast(key: number) {
    if (document.activeElement?.closest(".countdown-toast")) {
      (idle ? sessionsHeading : chatHeading).current?.focus({ preventScroll: true });
    }
    hub.dismissToast(key);
  }

  const failuresByMessage = new Map<string | undefined, typeof hub.failures>();
  for (const failure of hub.failures) {
    const turns = failuresByMessage.get(failure.after);
    if (turns) turns.push(failure);
    else failuresByMessage.set(failure.after, [failure]);
  }
  function renderFailedTurns(after?: string) {
    return failuresByMessage.get(after)?.map(({ id, error, text }) => <Fragment key={id}>
      <Bubble speaker="user" label={ui.you}>{text}</Bubble>
      <Notice tone="error">{error}</Notice>
    </Fragment>);
  }

  return <main className="workspace" data-thread-open={!idle || undefined}>
    <aside className="screen sessions">
      <ScreenHeader title="Sessioni" headingRef={sessionsHeading}>
        <Button icon="plus" aria-label="Crea nuova chat" disabled={!hub.loaded} onClick={hub.startDraft} />
      </ScreenHeader>
      {hub.listError ? idle && <div className="center-content">
        <Notice tone="error">{hub.listError}</Notice>
        <Button variant="outline" onClick={hub.retryList}>{ui.retry}</Button>
      </div> : !hub.loaded ? <p className="center-content muted" role="status">{ui.loading}</p> :
        hub.chats.length ? <ul className="session-list">{hub.chats.map((item) => <li key={item.id}>
          <SessionRow topic={item.topic} title={item.title} detail={audienceLabel(item, hub.profile?.user.id)}
            selected={selected?.id === item.id} onClick={() => {
              if (selected?.id !== item.id || hub.detailError) void hub.openChat(item.id);
            }} />
        </li>)}</ul> : <div className="center-content">
          <TopicIcon topic="lists" /><p>Nessuna sessione</p>
        </div>}
    </aside>

    <section className="screen thread" aria-label="Conversazione">
      <ScreenHeader title={title} headingRef={chatHeading}>
        <Button className="back-button" variant="ghost" icon="back" aria-label="Torna alle sessioni" onClick={hub.backToSessions} />
      </ScreenHeader>
      {hub.listError && !idle ? <div className="center-content">
        <Notice tone="error">{hub.listError}</Notice>
        <Button variant="outline" onClick={hub.retryList}>{ui.retry}</Button>
      </div> : view.kind === "chat" && !chat ? <div className="center-content">
        {hub.detailError ? <>
          <Notice tone="error">{hub.detailError}</Notice>
          <Button variant="outline" onClick={() => void hub.openChat(view.id)}>{ui.retry}</Button>
        </> : <p className="muted" role="status">{hub.loadingChat ? "Apro la conversazione…" : ui.loading}</p>}
      </div> : <>
        {!chat?.messages.length && !pending && !hub.failures.length ? <div className="center-content"><AppMark /></div> :
          <div className="chat-scroll" ref={transcript} tabIndex={0} role="region" aria-label="Cronologia della chat"
            onScroll={(event) => {
              const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
              stickToBottom.current = scrollHeight - scrollTop - clientHeight <= clientHeight / 10;
            }}>
            <div className="transcript" role="log" aria-label="Messaggi" aria-relevant="additions text">
              {renderFailedTurns()}
              {chat?.messages.map((message) => <Fragment key={message.id}>
                <Bubble speaker={message.author}
                  label={message.author === "assistant" ? app.name : message.authorId === hub.profile?.user.id ? ui.you : chat.owner.shortName}>
                  {message.text}
                </Bubble>
                {renderFailedTurns(message.id)}
              </Fragment>)}
              {pending && <Bubble speaker="user" label={ui.you}>{pending}</Bubble>}
            </div>
          </div>}
        {pending && <p className="sr-only" role="status">KinHub sta preparando la risposta…</p>}
      </>}
      {writable && <div id={contextNoticeId} className="context-warning">
        {hub.contextWarning && <>
          <Notice tone="warning">{hub.contextWarning}</Notice>
          {view.kind === "chat" && <Button variant="outline" onClick={hub.continueInNewChat}>Continua in una nuova chat</Button>}
        </>}
      </div>}
      {writable ? <Composer value={hub.draft} onChange={hub.setDraft} onSend={() => {
        stickToBottom.current = true;
        void hub.send();
      }} onSettings={openSettings} account={accountButton} sending={Boolean(pending)} blocked={hub.sending}
        sendBlocked={hub.sendBlocked} descriptionId={hub.contextWarning ? contextNoticeId : undefined} /> :
        chat ? <div className="composer">
          <div className="composer-field read-only"><Icon name="lock" /><span>Sola lettura · Chat di {chat.owner.shortName}</span></div>
          {accountButton}
        </div> : <div className="standalone-account">{accountButton}</div>}
    </section>

    <div className="toast-region">
      <span className="sr-only" role="status">{toast && <span key={toast.key}>{toast.text}</span>}</span>
      {toast && <CountdownToast key={toast.key} tone={toast.tone} announce={false}
        onDismiss={() => dismissToast(toast.key)}>{toast.text}</CountdownToast>}
    </div>

    {overlay === "account" && <AccountMenu name={name} onDismiss={closeOverlay} onSignOut={() => {
      closeOverlay();
      void hub.signOut();
    }} onSettings={() => {
      closeOverlay();
      hub.notify("Le impostazioni dell’account non sono ancora disponibili.", "warning");
    }} />}
    {overlay === "settings" && settings && <Modal title="Impostazioni" onDismiss={closeOverlay} busy={saving}>
      <SettingsForm value={settings} onChange={(value) => { setSettings(value); setFormError(""); }}
        onSave={(event) => void save(event)} busy={saving} error={formError}
        onShare={chat?.isOwned ? () => { setRecipients(chat.sharedWith.map(({ id }) => id)); setOverlay("share"); } : undefined}
        onDelete={chat?.isOwned ? () => setOverlay("delete") : undefined} />
    </Modal>}
    {overlay === "share" && chat && <Modal title="Condividi chat" onDismiss={backToSettings} busy={saving}>
      <ShareForm members={hub.profile?.familyMembers ?? []} recipients={recipients}
        onChange={(value) => { setRecipients(value); setFormError(""); }} onBack={backToSettings}
        onSave={(event) => void save(event)} busy={saving} error={formError} />
    </Modal>}
    {overlay === "delete" && chat && <Modal title="Eliminare la chat?" onDismiss={backToSettings} busy={saving}>
      <DeleteForm title={chat.title} onBack={backToSettings} onSave={(event) => void save(event)} busy={saving} error={formError} />
    </Modal>}
  </main>;
}
