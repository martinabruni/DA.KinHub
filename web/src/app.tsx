import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronLeft, Ellipsis, LockKeyhole, MessageCircle, Plus, Send, Share2, Sparkles } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { Toaster, toast } from "sonner";
import type { ChatDetail, ChatProfile, ChatSummary } from "../../shared/conversations";
import { messages } from "../../shared/i18n";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ErrorNotice } from "@/design-system/error-notice";
import { Flow } from "@/design-system/flow";
import { Text } from "@/design-system/typography";
import { initializeAuth, LoginError, SessionExpired } from "./auth";
import { ConversationFailure, conversationsApi } from "./conversation-api";
import { ThemeToggle } from "./theme";
import { AccountMenu, TopBar } from "./top-bar";
import { TopicIcon } from "./conversation-visuals";

type ClientAuth = Awaited<ReturnType<typeof initializeAuth>>;
const { app, ui, clientErrors } = messages;
type Edit = "rename" | "share" | "delete";

export function App() {
  const [auth, setAuth] = useState<ClientAuth | null>(null);
  const [account, setAccount] = useState<ClientAuth["current"]>(null);
  const [profile, setProfile] = useState<ChatProfile>();
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [chat, setChat] = useState<ChatDetail>();
  const [draft, setDraft] = useState("");
  const [notice, setNotice] = useState("");
  const [starting, setStarting] = useState(true);
  const [conversationsLoaded, setConversationsLoaded] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [loadingChat, setLoadingChat] = useState(false);
  const [detailRetry, setDetailRetry] = useState(0);
  const [sending, setSending] = useState(false);
  const [editing, setEditing] = useState<Edit | null>(null);
  const [editValue, setEditValue] = useState("");
  const [editError, setEditError] = useState("");
  const [editBusy, setEditBusy] = useState(false);
  const [draftMode, setDraftMode] = useState(false);
  const generation = useRef(0);
  const active = useRef<AbortController | null>(null);
  const creatingChat = useRef(false);
  const sendingChatId = useRef<string | undefined>(undefined);
  const savingEdit = useRef(false);
  const transcript = useRef<HTMLDivElement>(null);
  const accountRef = useRef(account);
  const selectedIdRef = useRef(selectedId);
  const dialogRef = useRef<HTMLElement>(null);
  const dialogTriggerRef = useRef<HTMLElement | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const conversationListHeading = useRef<HTMLHeadingElement>(null);
  const restoreFocus = useRef(false);
  accountRef.current = account;
  selectedIdRef.current = selectedId;
  const stickToBottom = useRef(true);

  useEffect(() => {
    let alive = true;
    initializeAuth().then((clientAuth) => {
      if (alive) { setAuth(clientAuth); setAccount(clientAuth.current); }
    }).catch(() => { if (alive) setNotice(clientErrors.startup); })
      .finally(() => { if (alive) setStarting(false); });
    return () => { alive = false; active.current?.abort(); generation.current++; };
  }, []);

  useEffect(() => {
    if (transcript.current && stickToBottom.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [chat, sending]);

  function clearConversation() {
    setProfile(undefined); setChats([]); setChat(undefined); setSelectedId(undefined); setDraft("");
    setLoadingChat(false); setSending(false); setEditing(null); setDraftMode(false); stickToBottom.current = true;
  }

  function isCurrent(requestGeneration: number, session: NonNullable<typeof account>, chatId?: string) {
    return generation.current === requestGeneration && accountRef.current === session &&
      (chatId === undefined || selectedIdRef.current === chatId);
  }

  async function handleApiError(error: unknown, requestGeneration = generation.current, session = account, chatId?: string) {
    if (!session || !isCurrent(requestGeneration, session, chatId)) return;
    if (error instanceof SessionExpired) {
      session.expire?.(); generation.current++; active.current?.abort(); setAccount(null); clearConversation();
      setNotice(clientErrors.expired);
    } else setNotice(error instanceof ConversationFailure ? error.message : clientErrors.network);
  }

  useEffect(() => {
    if (!account) return;
    setConversationsLoaded(false);
    const requestGeneration = ++generation.current;
    const controller = new AbortController();
    void (async () => {
      try {
        const headers = await account.headers();
        const [me, list] = await Promise.all([
          conversationsApi.profile(headers, controller.signal),
          conversationsApi.list(headers, controller.signal),
        ]);
        if (requestGeneration !== generation.current) return;
        setProfile(me); setChats(list); setSelectedId(undefined); setDraftMode(list.length === 0); setNotice("");
      } catch (error) {
        if (controller.signal.aborted || requestGeneration !== generation.current) return;
        await handleApiError(error, requestGeneration, account);
      } finally {
        if (requestGeneration === generation.current) setConversationsLoaded(true);
      }
    })();
    return () => controller.abort();
  }, [account]);

  useEffect(() => {
    if (!account || !selectedId) { setChat(undefined); setLoadingChat(false); return; }
    const requestGeneration = generation.current;
    const controller = new AbortController();
    setLoadingChat(true);
    void (async () => {
      try {
        const detail = await conversationsApi.detail(selectedId, await account.headers(), controller.signal);
        if (requestGeneration === generation.current && selectedIdRef.current === selectedId &&
            (!active.current || sendingChatId.current !== selectedId)) setChat(detail);
      } catch (error) {
        if (controller.signal.aborted || requestGeneration !== generation.current) return;
        if (error instanceof SessionExpired) await handleApiError(error, requestGeneration, account, selectedId);
        else { setNotice(error instanceof ConversationFailure ? error.message : clientErrors.network); setChat(undefined); }
      } finally { if (!controller.signal.aborted) setLoadingChat(false); }
    })();
    return () => controller.abort();
  }, [account, selectedId, detailRetry]);

  async function signIn() {
    if (!auth || authBusy) return;
    setNotice(""); setAuthBusy(true);
    try {
      const session = await auth.login();
      generation.current++; clearConversation(); setAccount(session);
    } catch (error) {
      if (error instanceof LoginError) setNotice(error.message);
      else if (!(error instanceof Error && error.name === "BrowserAuthError" && error.message.includes("user_cancelled"))) setNotice(clientErrors.signIn);
    } finally { setAuthBusy(false); }
  }

  async function signOut() {
    if (!account || authBusy) return;
    setAuthBusy(true); generation.current++; active.current?.abort(); active.current = null; clearConversation(); setNotice("");
    try { await account.logout(); setAccount(null); }
    catch (error) {
      if (error instanceof LoginError) { setAccount(null); setNotice(error.message); }
      else setNotice(clientErrors.signOut);
    } finally { setAuthBusy(false); }
  }

  async function createChat() {
    if (!account || !conversationsLoaded || creatingChat.current) return;
    creatingChat.current = true;
    const requestGeneration = generation.current;
    const session = account;
    try {
      const headers = await session.headers();
      if (!isCurrent(requestGeneration, session)) return;
      const created = await conversationsApi.create({}, headers);
      if (!isCurrent(requestGeneration, session)) return;
      setChats((items) => [created, ...items]); setSelectedId(created.id); selectedIdRef.current = created.id;
      setChat(created); setDraftMode(false); setNotice("");
    } catch (error) { await handleApiError(error, requestGeneration, session); }
    finally { creatingChat.current = false; }
  }

  async function send(text = draft) {
    const question = text.trim();
    if (!question || question.length > 2000 || !account || (!draftMode && !chat?.isOwned) || authBusy || active.current) return;
    const requestGeneration = generation.current;
    const session = account;
    const optimisticId = `pending-${Date.now()}`;
    const controller = new AbortController();
    let requestChatId: string | undefined = draftMode ? undefined : chat?.id;
    active.current = controller; setSending(true); setNotice(""); setDraft(""); stickToBottom.current = true;
    sendingChatId.current = requestChatId;
    try {
      let selected = chat;
      if (draftMode) {
        const created = await conversationsApi.create({}, await session.headers());
        if (!isCurrent(requestGeneration, session) || controller.signal.aborted) return;
        selected = created; setChat(created); setChats((items) => [created, ...items]);
        setSelectedId(created.id); selectedIdRef.current = created.id; setDraftMode(false);
        requestChatId = created.id;
        sendingChatId.current = created.id;
      }
      if (!selected || !isCurrent(requestGeneration, session, selected.id)) return;
      const selectedChat = selected;
      setChat((previous) => previous?.id === selectedChat.id ? { ...previous, messages: [...previous.messages,
        { id: optimisticId, author: "user", authorId: profile?.user.id ?? null, text: question, createdAt: new Date().toISOString() }] } : previous);
      const result = await conversationsApi.send(selectedChat.id, question, await session.headers(), controller.signal);
      if (!isCurrent(requestGeneration, session, selectedChat.id)) return;
      setChat((previous) => {
        if (previous?.id !== selectedChat.id) return previous;
        const existing = new Set(previous.messages.map(({ id }) => id));
        const confirmed = result.messages.filter(({ id }) => !existing.has(id));
        return { ...previous, messages: [...previous.messages.filter(({ id }) => id !== optimisticId), ...confirmed] };
      });
      setChats((items) => items.map((item) => item.id === selectedChat.id ? { ...item, updatedAt: new Date().toISOString() } : item));
    } catch (error) {
      if (controller.signal.aborted || !isCurrent(requestGeneration, session, requestChatId) ||
          (requestChatId === undefined && (selectedIdRef.current !== undefined || !draftMode))) return;
      if (error instanceof SessionExpired) await handleApiError(error, requestGeneration, session);
      else {
        setNotice(error instanceof ConversationFailure ? error.message : clientErrors.network);
        setDraft(question);
        const selectedId = requestChatId;
        if (selectedId) try {
          const fresh = await conversationsApi.detail(selectedId, await session.headers());
          if (isCurrent(requestGeneration, session, selectedId)) setChat(fresh);
        } catch (recoveryError) { await handleApiError(recoveryError, requestGeneration, session, selectedId); }
      }
    } finally {
      if (active.current === controller) active.current = null;
      if (sendingChatId.current === requestChatId) sendingChatId.current = undefined;
      if (requestChatId && selectedIdRef.current === requestChatId) setDetailRetry((value) => value + 1);
      if (requestGeneration === generation.current) setSending(false);
    }
  }

  function openEdit(kind: Edit) {
    const currentChat = chat?.id === selectedId ? chat : undefined;
    if (!currentChat) return;
    dialogTriggerRef.current = kind === "share"
      ? document.querySelector<HTMLElement>('[aria-label="Condividi chat"]')
      : menuTriggerRef.current;
    setEditValue(kind === "rename" ? currentChat.title : kind === "share" ? `|${currentChat.sharedWith.map(({ id }) => id).join("|")}|` : "");
    setEditError("");
    setEditBusy(false);
    setEditing(kind);
  }

  function closeEdit() {
    restoreFocus.current = true;
    setEditing(null);
  }

  useEffect(() => {
    if (!editing) return;
    const dialog = dialogRef.current;
    const focusable = () => [...(dialog?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ) ?? [])].filter((element) => element.offsetParent !== null);
    focusable()[0]?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") { event.preventDefault(); closeEdit(); }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (!items.length) { event.preventDefault(); return; }
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [editing]);

  useEffect(() => {
    if (editing || !restoreFocus.current) return;
    restoreFocus.current = false;
    const target = dialogTriggerRef.current?.isConnected ? dialogTriggerRef.current : conversationListHeading.current;
    target?.focus({ preventScroll: true });
  }, [editing]);

  async function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!account || !chat || !editing || savingEdit.current) return;
    if (editing === "rename" && !editValue.trim()) {
      setEditError("Inserisci un nome valido per la chat.");
      return;
    }
    savingEdit.current = true;
    setEditBusy(true);
    setEditError("");
    const requestGeneration = generation.current;
    const session = account;
    const chatId = chat.id;
    const kind = editing;
    try {
      const headers = await session.headers();
      if (!isCurrent(requestGeneration, session, chatId)) return;
      if (kind === "delete") {
        await conversationsApi.delete(chatId, headers);
        if (!isCurrent(requestGeneration, session, chatId)) return;
        const remaining = chats.filter((item) => item.id !== chatId);
        setChats(remaining); setSelectedId(undefined); selectedIdRef.current = undefined; setChat(undefined);
        setDraftMode(remaining.length === 0); toast.success("Chat eliminata.", { duration: 3500 });
      } else {
        const input = kind === "rename"
          ? { title: editValue.trim() }
          : { sharedWithIds: profile?.familyMembers.filter((member) => editValue.includes(`|${member.id}|`)).map(({ id }) => id) ?? [] };
        const updated = await conversationsApi.update(chatId, input, headers);
        if (!isCurrent(requestGeneration, session, chatId)) return;
        setChats((items) => items.map((item) => item.id === updated.id ? updated : item));
        setChat((current) => current?.id === chatId ? { ...current, ...updated } : current);
        if (kind === "rename") toast.success("Nome aggiornato.", { duration: 3500 });
        else toast.success(updated.isShared ? "Condivisione aggiornata." : "Chat privata.", { duration: 3500 });
      }
      closeEdit();
    } catch (error) {
      if (error instanceof SessionExpired) await handleApiError(error, requestGeneration, session, chatId);
      else if (isCurrent(requestGeneration, session, chatId)) {
        const message = error instanceof ConversationFailure ? error.message : clientErrors.network;
        if (kind !== "delete" && error instanceof ConversationFailure &&
            (message === "Controlla i dati della chat e riprova." ||
             message === "Puoi condividere la chat solo con altri membri della tua famiglia.")) setEditError(message);
        else toast.error(message, { duration: 5000 });
      }
    } finally {
      savingEdit.current = false;
      setEditBusy(false);
    }
  }

  if (!account) return <main className="app-shell">
    <TopBar><ThemeToggle /></TopBar>
    <Toaster position="bottom-center" closeButton duration={3500} toastOptions={{ classNames: { toast: "sonner-toast" } }} />
    {starting ? <div className="loading" role="status"><span className="sr-only">{ui.loading}</span></div> : <div className="auth-body">
      <Card className="m-auto w-full max-w-sign-in">
        <CardHeader><Text as="h1" variant="title">{app.signInTitle}</Text></CardHeader>
        <CardContent><Flow gap="lg">
          {notice && <ErrorNotice text={notice} />}
          {auth && <Button size="lg" onClick={() => void signIn()} disabled={authBusy}>{authBusy ? ui.signingIn : ui.entraSignIn}</Button>}
          {!auth && <Button size="lg" onClick={() => window.location.reload()}>{ui.reload}</Button>}
        </Flow></CardContent>
      </Card>
    </div>}
  </main>;

  const activeChat = chat?.id === selectedId ? chat : undefined;
  const owns = activeChat?.isOwned ?? false;
  return <main className="app-shell">
    <TopBar><Flow direction="row" gap="xs" align="center" className="topbar-controls">
      <ThemeToggle />
      <AccountMenu name={profile?.user.name ?? account.name} onSignOut={() => void signOut()} disabled={authBusy} />
    </Flow></TopBar>
    <Toaster position="bottom-center" closeButton duration={3500} toastOptions={{ classNames: { toast: "sonner-toast" } }} />
    {notice && <ErrorNotice text={notice} className="workspace-notice" />}
    <div className={`taccuino${selectedId || draftMode ? " chat-open" : ""}`}>
      <aside className="conversation-sidebar" aria-labelledby="conversation-list-title">
        <div className="sidebar-heading"><h1 id="conversation-list-title" ref={conversationListHeading} tabIndex={-1}>Le conversazioni</h1>
          <Button size="sm" disabled={!conversationsLoaded || creatingChat.current} onClick={() => void createChat()}><Plus aria-hidden="true" /> Nuova chat</Button>
        </div>
        {chats.length ? <ul className="conversation-list">{chats.map((item) => <li key={item.id}>
          <button type="button" className="conversation-item" aria-current={selectedId === item.id ? "true" : undefined}
             onClick={() => { setSelectedId(item.id); selectedIdRef.current = item.id; setDraftMode(false); setNotice(""); }}>
            <TopicIcon topic={item.topic} /><span className="conversation-item-copy"><strong>{item.title}</strong><small>{audienceLabel(item, profile?.user.id)}</small></span>
          </button>
        </li>)}</ul> : <div className="sidebar-empty"><MessageCircle aria-hidden="true" /><p>Non ci sono ancora conversazioni.</p><span>Crea una chat per iniziare.</span></div>}
      </aside>
      <section className="conversation-pane" aria-labelledby="chat-title">
        {!selectedId ? <div className="welcome-empty"><span className="empty-sticker"><Sparkles aria-hidden="true" /></span>
          {draftMode && <Button className="mobile-back draft-back" variant="ghost" layout="icon" aria-label="Torna alle conversazioni" onClick={() => { setDraftMode(false); setDraft(""); }}><ChevronLeft aria-hidden="true" /></Button>}
          <h2>{draftMode ? "La chat di casa" : "Le tue conversazioni"}</h2>
          <p>{draftMode ? "Scrivi una domanda per iniziare. La chat verrà salvata quando invii il primo messaggio." : "Scegli una conversazione oppure creane una nuova."}</p>
          {draftMode ? <Flow asChild direction="row" gap="sm" align="stretch" className="composer draft-composer"><form onSubmit={(event) => { event.preventDefault(); void send(); }}>
            <Label className="sr-only" htmlFor="question">{ui.ask}</Label>
            <Textarea id="question" variant="embedded" value={draft} maxLength={2000} rows={2}
              aria-label="Scrivi un messaggio" onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } }}
              disabled={authBusy || sending} placeholder="Scrivi a KinHub…" />
            <Button className="send-button" layout="icon" type="submit" disabled={!draft.trim() || sending || authBusy} aria-label={ui.send} title={ui.send}><Send aria-hidden="true" /></Button>
          </form></Flow> : <Button onClick={() => void createChat()}><Plus aria-hidden="true" /> Nuova chat</Button>}
        </div>
          : !activeChat ? <div className="conversation-loading">
              <Button className="mobile-back" variant="ghost" layout="icon" aria-label="Torna alle conversazioni" onClick={() => setSelectedId(undefined)}><ChevronLeft aria-hidden="true" /></Button>
              {loadingChat ? <p role="status">Apro la conversazione…</p> : <><p role="alert">{notice || "Non è stato possibile aprire la chat."}</p>
                <Button variant="outline" onClick={() => { setNotice(""); setDetailRetry((value) => value + 1); }}>Riprova</Button></>}
            </div>
          : <>
            <header className="conversation-header">
              <Button className="mobile-back" variant="ghost" layout="icon" aria-label="Torna alle conversazioni" onClick={() => setSelectedId(undefined)}><ChevronLeft aria-hidden="true" /></Button>
              <TopicIcon topic={activeChat.topic} />
              <div className="conversation-heading"><h2 id="chat-title" tabIndex={-1}>{activeChat.title}</h2><p>{audienceLabel(activeChat, profile?.user.id)}</p></div>
              {owns && <div className="chat-actions">
                <Button size="sm" variant="outline" aria-label="Condividi chat" onClick={() => openEdit("share")}><Share2 aria-hidden="true" /><span>Condividi</span></Button>
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger asChild><Button ref={menuTriggerRef} variant="ghost" layout="icon" aria-label="Azioni della chat" title="Azioni della chat"><Ellipsis aria-hidden="true" /></Button></DropdownMenu.Trigger>
                  <DropdownMenu.Portal><DropdownMenu.Content className="action-menu-content" align="end" side="bottom" sideOffset={4} collisionPadding={8}>
                    <DropdownMenu.Item className="action-menu-item" onSelect={() => openEdit("rename")}>Rinomina</DropdownMenu.Item>
                    <DropdownMenu.Item className="action-menu-item danger-action" onSelect={() => openEdit("delete")}>Elimina chat</DropdownMenu.Item>
                  </DropdownMenu.Content></DropdownMenu.Portal>
                </DropdownMenu.Root>
              </div>}
            </header>
            <div className="chat-scroll" ref={transcript} onScroll={(event) => {
              const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
              stickToBottom.current = scrollHeight - scrollTop - clientHeight < clientHeight / 10;
            }}>
              <div className="transcript" role="log" aria-label="Messaggi della chat" aria-relevant="additions text">
                {activeChat.messages.length ? activeChat.messages.map((message) => <article className={`chat-message${message.author === "user" ? " from-user" : ""}`} key={message.id}>
                  {message.author === "assistant" && <span className="assistant-mark"><Sparkles aria-hidden="true" /></span>}
                  <div className="message-body"><strong>{message.author === "assistant" ? app.name : message.authorId === profile?.user.id ? "Tu" : activeChat.owner.shortName}</strong><p>{message.text}</p></div>
                </article>) : <div className="thread-empty"><span className="empty-sticker"><MessageCircle aria-hidden="true" /><Sparkles aria-hidden="true" /></span><h3>Da dove cominciamo?</h3><p>Scrivi una domanda per iniziare questa conversazione.</p></div>}
                {sending && <p className="sending-status" role="status"><Sparkles aria-hidden="true" /> KinHub sta preparando la risposta…</p>}
              </div>
            </div>
            {owns ? <Flow asChild direction="row" gap="sm" align="stretch" className="composer"><form onSubmit={(event) => { event.preventDefault(); void send(); }}>
              <Label className="sr-only" htmlFor="question">{ui.ask}</Label>
              <Textarea id="question" variant="embedded" value={draft} maxLength={2000} rows={2}
                aria-label="Scrivi un messaggio"
                onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); }
                }} disabled={authBusy || sending} placeholder="Scrivi a KinHub…" />
              <Button className="send-button" layout="icon" type="submit" disabled={!draft.trim() || sending || authBusy} aria-label={ui.send} title={ui.send}><Send aria-hidden="true" /></Button>
            </form></Flow> : <div className="readonly-note"><LockKeyhole aria-hidden="true" /> Sola lettura · Chat di {activeChat.owner.shortName}</div>}
          </>}
      </section>
    </div>
    {editing && activeChat && <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeEdit(); }}>
      <section ref={dialogRef} className="edit-dialog" role="dialog" aria-modal="true" aria-labelledby="edit-title" tabIndex={-1}>
        <h2 id="edit-title">{editing === "share" ? "Condividi chat" : editing === "rename" ? "Rinomina chat" : "Eliminare la chat?"}</h2>
        <p>{editing === "share" ? `Scegli chi può leggere tutta la cronologia di «${activeChat.title}».` : editing === "delete" ? `«${activeChat.title}» e i suoi messaggi verranno eliminati. Non puoi annullare questa azione.` : "Scegli un nome per la conversazione."}</p>
          <form onSubmit={(event) => void saveEdit(event)}>
          {editing === "rename" && <label className="edit-field">Nome della chat<Input autoFocus name="title" value={editValue} onChange={(event) => { setEditValue(event.target.value); setEditError(""); }} onInvalid={(event) => { event.preventDefault(); setEditError("Inserisci un nome valido per la chat."); }} maxLength={60} required pattern=".*\S.*" disabled={editBusy} aria-invalid={!!editError} aria-describedby={editError ? "edit-error" : undefined} /></label>}
          {editing === "share" && <fieldset className="sharing-options"><legend>Membri della famiglia</legend>
            {profile?.familyMembers.length ? profile.familyMembers.map((member) => <label key={member.id}><span>{member.name}<small>Può leggere</small></span>
               <input type="checkbox" disabled={editBusy} checked={editValue.includes(`|${member.id}|`)} onChange={(event) => { setEditValue((value) =>
                 event.target.checked ? `${value}${member.id}|` : value.replace(`|${member.id}|`, "|")); setEditError(""); }} /></label>)
              : <p>Non ci sono membri disponibili con cui condividere questa chat.</p>}
          </fieldset>}
          {editError && <p id="edit-error" className="edit-error" role="alert">{editError}</p>}
          <div className="dialog-actions"><Button type="button" variant="outline" disabled={editBusy} onClick={closeEdit}>Annulla</Button>
            <Button type="submit" disabled={editBusy} variant={editing === "delete" ? "destructive" : "default"}>{editBusy ? "Salvataggio…" : editing === "delete" ? "Elimina chat" : "Salva modifiche"}</Button></div>
        </form>
      </section>
    </div>}
  </main>;
}

function audienceLabel(chat: ChatSummary, currentUserId?: string) {
  if (!chat.isOwned) {
    const participants = chat.sharedWith.filter(({ id }) => id !== currentUserId).map(({ shortName }) => shortName);
    return `Da ${chat.owner.shortName}${participants.length ? ` · Con ${new Intl.ListFormat("it").format(participants)}` : ""}`;
  }
  if (!chat.isShared || chat.sharedWith.length === 0) return "Privata · Solo tu";
  return `Condivisa con ${new Intl.ListFormat("it").format(chat.sharedWith.map(({ shortName }) => shortName))}`;
}
