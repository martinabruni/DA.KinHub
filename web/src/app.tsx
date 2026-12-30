import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent } from "react";
import type { ChatSummary } from "../../shared/conversations";
import { messages } from "../../shared/i18n";
import {
  AccountButton, ActionRow, AppMark, Bubble, Button, Composer, CountdownToast, Modal, Notice, ScreenHeader, SessionRow,
} from "./design-system/components";
import { Icon, TopicIcon } from "./design-system/icons";
import { AccountMenu, DeleteForm, SettingsForm, ShareForm, type ChatSettings } from "./kinhub-overlays";
import { getResolvedTheme, subscribeToTheme } from "./design-system/theme-preference";
import { ThemePicker } from "./theme";
import { FamilyChatEntry, FamilyChatPane, FamilyInvitePage, FamilyPage } from "./family";
import { ProfileDeletePage } from "./profile-delete";
import { useKinHub } from "./use-kinhub";

type Overlay = "account" | "settings" | "share" | "delete";
const { app, ui } = messages;
const pendingInviteKey = "kinhub.pending-invite";
const pendingInviteReturnKey = "kinhub.pending-invite-return";

function isInvitePath(path: string) {
  return path.replace(/\/+$/, "") === "/invites" || /^\/invites\/[^/]+\/?$/.test(path);
}

function inviteFromLocation(location: Pick<Location, "pathname" | "hash">) {
  const legacyMatch = /^\/invites\/([^/]+)\/?$/.exec(location.pathname);
  if (legacyMatch) {
    try { return decodeURIComponent(legacyMatch[1]); } catch { return legacyMatch[1]; }
  }
  if (location.pathname.replace(/\/+$/, "") !== "/invites") return undefined;
  return new URLSearchParams(location.hash.replace(/^#/, "")).get("token") || undefined;
}

function rememberInvite(token: string) {
  try {
    sessionStorage.setItem(pendingInviteKey, token);
    return true;
  } catch { return false; }
}

function clearRememberedInvite() {
  try {
    sessionStorage.removeItem(pendingInviteKey);
    sessionStorage.removeItem(pendingInviteReturnKey);
  } catch { /* Storage may be disabled. */ }
}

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
  const [page, setPage] = useState(() => window.location.pathname);
  const previousPath = useRef(window.location.pathname);
  const [inviteToken, setInviteToken] = useState(() => inviteFromLocation(window.location));
  const [familyChatOpen, setFamilyChatOpen] = useState(false);
  const activeTheme = useSyncExternalStore(subscribeToTheme, getResolvedTheme);
  const [themeConfetti, setThemeConfetti] = useState(false);
  const previousTheme = useRef(activeTheme);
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
    const syncPage = () => {
      const path = window.location.pathname;
      if (isInvitePath(previousPath.current) && !isInvitePath(path)) {
        clearRememberedInvite();
        setInviteToken(undefined);
      }
      previousPath.current = path;
      setPage(path);
      setInviteToken(inviteFromLocation(window.location));
      if (path.startsWith("/settings") || path.startsWith("/invites")) setFamilyChatOpen(false);
    };
    window.addEventListener("popstate", syncPage);
    window.addEventListener("hashchange", syncPage);
    return () => {
      window.removeEventListener("popstate", syncPage);
      window.removeEventListener("hashchange", syncPage);
    };
  }, []);

  function navigate(path: string) {
    if (window.location.pathname !== path) {
      window.history.pushState({ kinhubSettingsFrom: window.location.pathname }, "", path);
    }
    previousPath.current = path;
    setPage(path);
  }

  useEffect(() => {
    if (account && !inviteToken) {
      try {
        const path = window.location.pathname;
        const onInviteRoute = isInvitePath(path);
        const returnedFromSignIn = path === "/" && sessionStorage.getItem(pendingInviteReturnKey) === "1";
        const stored = onInviteRoute || returnedFromSignIn ? sessionStorage.getItem(pendingInviteKey) : null;
        if (stored) {
          sessionStorage.removeItem(pendingInviteReturnKey);
          setInviteToken(stored);
          setPage("/invites");
          previousPath.current = "/invites";
          window.history.replaceState(window.history.state, "", "/invites");
        }
      } catch { /* An invite in the URL fragment remains available without session storage. */ }
      return;
    }

    if (!inviteToken) return;
    const path = window.location.pathname;
    if (path !== "/invites" || window.location.hash) {
      const saved = account ? rememberInvite(inviteToken) : false;
      const cleanPath = account && saved ? "/invites" : `/invites#${new URLSearchParams({ token: inviteToken })}`;
      if (!account || saved || path !== "/invites") {
        window.history.replaceState(window.history.state, "", cleanPath);
        setPage("/invites");
        previousPath.current = "/invites";
      }
    }
    if (!account) return;
    rememberInvite(inviteToken);
  }, [account, inviteToken]);

  function clearInvite() {
    clearRememberedInvite();
    setInviteToken(undefined);
  }

  function consumeInvite() {
    clearRememberedInvite();
    if (window.location.pathname === "/invites" && window.location.hash) {
      window.history.replaceState(window.history.state, "", "/invites");
    }
  }

  function beginSignIn() {
    const token = inviteToken ?? inviteFromLocation(window.location);
    if (token && rememberInvite(token)) {
      try { sessionStorage.setItem(pendingInviteReturnKey, "1"); } catch { /* The fragment remains available without session storage. */ }
    }
    void hub.signIn();
  }

  useEffect(() => {
    if (previousTheme.current === activeTheme) return;
    previousTheme.current = activeTheme;
    if (activeTheme !== "neon-arcade") return;
    setThemeConfetti(true);
    const timer = window.setTimeout(() => setThemeConfetti(false), 1200);
    return () => window.clearTimeout(timer);
  }, [activeTheme]);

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

  if (account && page.startsWith("/settings")) {
    const back = () => {
      if (window.history.state?.kinhubSettingsFrom) window.history.back();
      else navigate("/");
    };
    const settingsPage = page.replace(/\/+$/, "") || "/settings";
    if (settingsPage === "/settings/delete-profile") {
      return <main className="settings-page">
        <ProfileDeletePage account={account} onExpired={hub.signOut} onBack={back} />
      </main>;
    }
    const pageTitle = settingsPage === "/settings/preferences" ? "Preferenze"
      : settingsPage === "/settings/family" ? "Famiglia" : "Impostazioni";
    return <main className="settings-page">
      {settingsPage === "/settings/family" ? <FamilyPage account={account} onExpired={hub.signOut}
        currentUserId={hub.profile?.user.id} onBack={back} onOpenChat={() => { hub.backToSessions(); setFamilyChatOpen(true); navigate("/"); }} /> :
      <section className="screen settings-screen">
        <ScreenHeader title={pageTitle}>
          <Button variant="ghost" icon="back" aria-label="Torna indietro" onClick={back} />
        </ScreenHeader>
        {settingsPage === "/settings" ? <nav className="settings-options" aria-label="Impostazioni account">
          <ActionRow icon="share" next onClick={() => navigate("/settings/family")}>Famiglia</ActionRow>
          <ActionRow icon="settings" next onClick={() => navigate("/settings/preferences")}>Preferenze</ActionRow>
          <ActionRow icon="trash" danger next onClick={() => navigate("/settings/delete-profile")}>Elimina profilo</ActionRow>
          <ActionRow icon="logout" danger onClick={() => void hub.signOut()}>Logout</ActionRow>
        </nav> : settingsPage === "/settings/preferences" ? <div className="settings-content">
          <ThemePicker />
        </div> : null}
      </section>}
    </main>;
  }

  if (account && isInvitePath(page) && inviteToken) {
    return <FamilyInvitePage key={inviteToken} account={account} onExpired={hub.signOut} onBack={() => { clearInvite(); navigate("/settings/family"); }}
      onConsumed={consumeInvite} token={inviteToken} />;
  }

  if (!account) return <main className="sign-in">
    {activeTheme === "neon-arcade" && <span className="neon-float" aria-hidden="true" />}
    {hub.starting ? <p className="muted" role="status">{ui.loading}</p> : <div className="sign-in-content">
      <AppMark />
      <h1 className="type-title">{app.name}</h1>
      {hub.authError && <Notice tone="error">{hub.authError}</Notice>}
      {hub.auth ? <Button icon="microsoft" disabled={hub.authBusy} onClick={beginSignIn}>
        {hub.authBusy ? ui.signingIn : ui.entraSignIn}
      </Button> : <Button onClick={() => window.location.reload()}>{ui.reload}</Button>}
    </div>}
  </main>;

  const idle = view.kind === "sessions";
  const name = hub.profile?.user.name ?? account.name;
  const selected = view.kind === "chat" ? hub.chats.find(({ id }) => id === view.id) : undefined;
  const title = familyChatOpen ? "Chat della famiglia"
    : view.kind !== "chat" ? hub.draftSettings.title : chat?.title ?? selected?.title ?? ui.chat;
  const writable = view.kind !== "chat" || Boolean(chat?.isOwned);
  const threadOpen = familyChatOpen || !idle;
  const accountButton = <AccountButton name={name} expanded={overlay === "account"} onClick={() => setOverlay("account")} />;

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

  return <main className="workspace" data-thread-open={threadOpen || undefined}>
    {activeTheme === "neon-arcade" && <span className="neon-float" aria-hidden="true" />}
    {activeTheme === "neon-arcade" && themeConfetti && <span className="theme-confetti" aria-hidden="true">
      {["#FFE600", "#00F0FF", "#FF2E93", "#00FF94", "#FFFFFF", "#FFE600", "#00F0FF", "#FF2E93"].map((color, index) =>
        <i key={index} style={{ "--confetti-color": color, "--confetti-x": `${8 + index * 12}%`, "--confetti-delay": `${index * 55}ms` } as CSSProperties} />)}
    </span>}
    <aside className="screen sessions">
      <ScreenHeader title="Sessioni" headingRef={sessionsHeading}>
        <Button icon="plus" aria-label="Crea nuova chat privata" disabled={!hub.loaded} onClick={() => { setFamilyChatOpen(false); hub.startDraft(); }} />
      </ScreenHeader>
      {hub.listError ? idle && <div className="center-content">
        <Notice tone="error">{hub.listError}</Notice>
        <Button variant="outline" onClick={hub.retryList}>{ui.retry}</Button>
      </div> : !hub.loaded ? <p className="center-content muted" role="status">{ui.loading}</p> :
        hub.chats.length ? <ul className="session-list">{hub.chats.map((item) => <li key={item.id}>
          <SessionRow topic={item.topic} title={item.title} detail={audienceLabel(item, hub.profile?.user.id)}
            selected={selected?.id === item.id} onClick={() => {
              setFamilyChatOpen(false);
              if (selected?.id !== item.id || hub.detailError) void hub.openChat(item.id);
            }} />
        </li>)}</ul> : <div className="center-content">
          <TopicIcon topic="lists" /><p>Nessuna sessione</p>
        </div>}
      {hub.loaded && <div className="family-chat-entry">
        <FamilyChatEntry account={account} onExpired={hub.signOut} selected={familyChatOpen} onOpen={() => {
          hub.backToSessions();
          setFamilyChatOpen(true);
        }} />
      </div>}
    </aside>

    <section className="screen thread" aria-label="Conversazione">
      <ScreenHeader title={title} headingRef={chatHeading}>
        <Button className="back-button" variant="ghost" icon="back" aria-label="Torna alle sessioni"
          onClick={() => { setFamilyChatOpen(false); hub.backToSessions(); }} />
      </ScreenHeader>
      {familyChatOpen ? <FamilyChatPane account={account} onExpired={hub.signOut} currentUserId={hub.profile?.user.id}
        accountButton={<AccountButton name={name} expanded={overlay === "account"} onClick={() => setOverlay("account")} />} /> : <>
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
          {view.kind === "chat" && <Button onClick={hub.continueInNewChat}>Nuova Chat</Button>}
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
      </>}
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
      navigate("/settings");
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
