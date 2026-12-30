import { useEffect, useRef, useState } from "react";
import { estimateChatMessage, exceedsChatContext } from "../../shared/chat-context";
import type { ChatDetail, ChatProfile, ChatSummary } from "../../shared/conversations";
import { messages } from "../../shared/i18n";
import { initializeAuth, LoginError, SessionExpired } from "./auth";
import { ConversationFailure, conversationsApi } from "./conversation-api";
import type { ChatSettings } from "./kinhub-overlays";

type Auth = Awaited<ReturnType<typeof initializeAuth>>;
type View = { kind: "sessions" | "draft" } | { kind: "chat"; id: string };
type FailedTurn = { id: number; after?: string; text: string; error: string };
const { clientErrors } = messages;
const initialSettings: ChatSettings = { title: "Nuova chat", topic: "lists" };
const draftKey = (userId: string) => `kinhub.draft:${userId}`;

function errorText(error: unknown) {
  return error instanceof ConversationFailure ? error.message : clientErrors.network;
}

export function useKinHub() {
  const [auth, setAuth] = useState<Auth>();
  const [account, setAccount] = useState<Auth["current"]>(null);
  const [starting, setStarting] = useState(true);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [profile, setProfile] = useState<ChatProfile & { contextLimit: number }>();
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [listError, setListError] = useState("");
  const [listAttempt, setListAttempt] = useState(0);
  const [view, setView] = useState<View>({ kind: "draft" });
  const [focusVersion, setFocusVersion] = useState(0);
  const [chat, setChat] = useState<ChatDetail>();
  const [loadingChat, setLoadingChat] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [newText, setNewText] = useState("");
  const [draftSettings, setDraftSettings] = useState(initialSettings);
  const [chatDrafts, setChatDrafts] = useState<Record<string, string>>({});
  const [sending, setSending] = useState<{ text: string; target: View }>();
  const [failures, setFailures] = useState<FailedTurn[]>([]);
  const [toast, setToast] = useState<{ key: number; text: string; tone: "success" | "warning" }>();

  const authInit = useRef<ReturnType<typeof initializeAuth>>(undefined);
  const generation = useRef(0);
  const detailRequest = useRef<AbortController | null>(null);
  const operation = useRef<AbortController | null>(null);
  const currentView = useRef(view);
  const retryRequests = useRef(new Map<string, Map<string, string>>());
  const draftOwner = useRef<string>(undefined);
  const unconfirmedChats = useRef(new Set<string>());
  const toastSequence = useRef(0);
  const attemptSequence = useRef(0);

  useEffect(() => {
    let active = true;
    authInit.current ??= initializeAuth();
    void authInit.current.then((client) => {
      if (active) {
        setAuth(client);
        setAccount(client.current);
        if (client.redirectFailed) setAuthError(clientErrors.signIn);
      }
    }).catch(() => { if (active) setAuthError(clientErrors.startup); })
      .finally(() => { if (active) setStarting(false); });
    return () => {
      active = false;
      generation.current++;
      detailRequest.current?.abort();
      operation.current?.abort();
    };
  }, []);

  function showView(next: View) {
    currentView.current = next;
    setView(next);
  }

  function navigate(next: View) {
    detailRequest.current?.abort();
    showView(next);
    setFocusVersion((version) => version + 1);
    setChat(undefined);
    setLoadingChat(false);
    setDetailError("");
    setFailures([]);
  }

  function clearSession() {
    generation.current++;
    operation.current?.abort();
    operation.current = null;
    unconfirmedChats.current.clear();
    retryRequests.current.clear();
    setSending(undefined);
    setProfile(undefined);
    setChats([]);
    setLoaded(false);
    setListError("");
    draftOwner.current = undefined;
    setNewText("");
    setChatDrafts({});
    setDraftSettings(initialSettings);
    setToast(undefined);
    navigate({ kind: "draft" });
    setAccount(null);
  }

  function expire() {
    account?.expire?.();
    clearSession();
    setAuthError(clientErrors.expired);
  }

  useEffect(() => {
    if (!account) return;
    const controller = new AbortController();
    const sessionGeneration = generation.current;
    setLoaded(false);
    setListError("");
    void (async () => {
      try {
        const headers = await account.headers();
        const [me, list] = await Promise.all([
          conversationsApi.profile(headers, controller.signal),
          conversationsApi.list(headers, controller.signal),
        ]);
        if (controller.signal.aborted || sessionGeneration !== generation.current) return;
        if (draftOwner.current !== me.user.id) {
          draftOwner.current = me.user.id;
          try { setNewText(sessionStorage.getItem(draftKey(me.user.id)) ?? ""); }
          catch { /* The in-memory draft still works when storage is unavailable. */ }
        }
        setProfile(me);
        setChats(list);
        setLoaded(true);
      } catch (error) {
        if (controller.signal.aborted || sessionGeneration !== generation.current) return;
        if (error instanceof SessionExpired) expire();
        else setListError(errorText(error));
      }
    })();
    return () => controller.abort();
  }, [account, listAttempt]);

  async function signIn() {
    if (!auth || authBusy) return;
    setAuthBusy(true);
    setAuthError("");
    try {
      await auth.login();
    } catch (error) {
      if (error instanceof LoginError) setAuthError(error.message);
      else if (!(error instanceof Error && error.name === "BrowserAuthError" && error.message.includes("user_cancelled"))) {
        setAuthError(clientErrors.signIn);
      }
    } finally { setAuthBusy(false); }
  }

  async function signOut() {
    if (!account || authBusy) return;
    setAuthBusy(true);
    setAuthError("");
    updateNewText("");
    clearSession();
    try { await account.logout(); }
    catch (error) { setAuthError(error instanceof LoginError ? error.message : clientErrors.signOut); }
    finally { setAuthBusy(false); }
  }

  function startDraft() {
    if (currentView.current.kind !== "draft") navigate({ kind: "draft" });
  }

  function backToSessions() {
    navigate({ kind: "sessions" });
  }

  async function openChat(id: string) {
    if (!account) return;
    navigate({ kind: "chat", id });
    setLoadingChat(true);
    const controller = new AbortController();
    detailRequest.current = controller;
    try {
      const detail = await conversationsApi.detail(id, await account.headers(), controller.signal);
      if (!controller.signal.aborted) setChat(detail);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof SessionExpired) expire();
      else setDetailError(errorText(error));
    } finally {
      if (detailRequest.current === controller) {
        detailRequest.current = null;
        setLoadingChat(false);
      }
    }
  }

  function notify(text: string, tone: "success" | "warning" = "success") {
    setToast({ key: ++toastSequence.current, text, tone });
  }

  function confirmFirstSend(id: string) {
    if (unconfirmedChats.current.delete(id)) notify("Chat creata");
  }

  function updateNewText(text: string) {
    setNewText(text);
    if (!draftOwner.current) return;
    try {
      const key = draftKey(draftOwner.current);
      if (text) sessionStorage.setItem(key, text);
      else sessionStorage.removeItem(key);
    } catch { /* The in-memory draft is already updated. */ }
  }

  function updateChatText(id: string, text: string) {
    setChatDrafts((drafts) => ({ ...drafts, [id]: text }));
  }

  const draft = view.kind === "chat" ? chatDrafts[view.id] ?? "" : newText;
  const setDraft = (text: string) => view.kind === "chat" ? updateChatText(view.id, text) : updateNewText(text);
  const context = view.kind === "chat" ? chat?.context : profile && { limit: profile.contextLimit, used: 0 };
  const contextFull = context && exceedsChatContext(context, "a");
  const draftTooLong = Boolean(context && draft.trim() && exceedsChatContext(context, draft));
  const contextWarning = contextFull ? messages.apiErrors.CHAT_CONTEXT_LIMIT :
    draftTooLong ? "Il messaggio supera il contesto disponibile. Accorcialo o continua in una nuova chat." : undefined;

  function continueInNewChat() {
    if (!newText && draft) updateNewText(draft);
    startDraft();
  }

  async function send() {
    const question = draft.trim();
    if (!question || question.length > 2000 || !account || operation.current || !context ||
      exceedsChatContext(context, question) || (view.kind === "chat" && !chat?.isOwned)) return;
    const controller = new AbortController();
    operation.current = controller;
    setSending({ text: question, target: view });
    setDraft("");
    const attemptId = ++attemptSequence.current;
    let selected = chat;

    function showDetail(detail: ChatDetail) {
      const current = currentView.current;
      if (current.kind !== "chat" || current.id !== detail.id) return;
      detailRequest.current?.abort();
      setLoadingChat(false);
      setDetailError("");
      setChat(detail);
    }

    try {
      const headers = await account.headers();
      if (view.kind !== "chat") {
        selected = await conversationsApi.create(draftSettings, headers, controller.signal);
        if (controller.signal.aborted) return;
        const created = selected;
        unconfirmedChats.current.add(created.id);
        setChats((list) => [created, ...list]);
        const target = { kind: "chat", id: created.id } as const;
        if (currentView.current === view) {
          showView(target);
          setChat(created);
          setDraftSettings(initialSettings);
        }
        setSending({ text: question, target });
      }
      if (!selected || controller.signal.aborted) return;
      const selectedId = selected.id;
      const retries = retryRequests.current.get(selectedId) ?? new Map<string, string>();
      const requestId = retries.get(question) ?? crypto.randomUUID();
      retries.set(question, requestId);
      retryRequests.current.set(selectedId, retries);
      const submit = () => conversationsApi.send(selectedId, question, requestId, headers, controller.signal);
      const { messages: confirmed, context } = await submit().catch((error: unknown) => {
        if (controller.signal.aborted || error instanceof ConversationFailure || error instanceof SessionExpired) throw error;
        // A transport failure may hide a successful write. Reuse the same request ID.
        return submit();
      });
      if (controller.signal.aborted) return;
      retries.delete(question);
      if (!retries.size) retryRequests.current.delete(selectedId);
      const updatedAt = confirmed.at(-1)?.createdAt ?? selected.updatedAt;
      const existing = new Set(selected.messages.map(({ id }) => id));
      const messages = [...selected.messages, ...confirmed.filter(({ id }) => !existing.has(id))];
      showDetail({ ...selected, updatedAt, messages, context });
      setChats((list) => list.map((item) => item.id === selectedId ? { ...item, updatedAt } : item));
      confirmFirstSend(selectedId);
      if (messages.reduce((total, { text }) => total + estimateChatMessage(text), 0) !== context.used) {
        // Another tab may have sent a turn since this tab last loaded the transcript.
        const fresh = await conversationsApi.detail(selectedId, headers, controller.signal).catch(() => undefined);
        if (fresh && !controller.signal.aborted) showDetail(fresh);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof SessionExpired) { expire(); return; }
      const overLimit = error instanceof ConversationFailure && error.code === "CHAT_CONTEXT_LIMIT";
      if (selected && overLimit && error.context) showDetail({ ...selected, context: error.context });
      if (selected) {
        try {
          const fresh = await conversationsApi.detail(selected.id, await account.headers(), controller.signal);
          if (controller.signal.aborted) return;
          showDetail(fresh);
        } catch (recoveryError) {
          if (controller.signal.aborted) return;
          if (recoveryError instanceof SessionExpired) { expire(); return; }
        }
      }
      if (selected) updateChatText(selected.id, question);
      else updateNewText(question);
      const current = currentView.current;
      if (selected ? current.kind === "chat" && current.id === selected.id : current === view) {
        if (!overLimit) setFailures((turns) => [...turns, {
          id: attemptId, after: selected?.messages.at(-1)?.id, text: question, error: errorText(error),
        }]);
      }
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        setSending(undefined);
      }
    }
  }

  async function save(kind: "settings" | "share" | "delete", settings: ChatSettings, recipients: string[]) {
    const title = settings.title.trim();
    if (kind === "settings" && !title) throw new Error("Inserisci un titolo valido per la chat.");
    if (view.kind !== "chat" && kind === "settings") {
      setDraftSettings({ ...settings, title });
      return true;
    }
    if (!account || !chat?.isOwned || operation.current) return false;
    const controller = new AbortController();
    operation.current = controller;
    try {
      const headers = await account.headers();
      if (kind === "delete") {
        await conversationsApi.delete(chat.id, headers, controller.signal);
        if (controller.signal.aborted) return false;
        unconfirmedChats.current.delete(chat.id);
        retryRequests.current.delete(chat.id);
        updateChatText(chat.id, "");
        setChats((list) => list.filter(({ id }) => id !== chat.id));
        navigate({ kind: "draft" });
        notify("Chat eliminata");
      } else {
        const input = kind === "settings" ? { title, topic: settings.topic } : { sharedWithIds: recipients };
        const updated = await conversationsApi.update(chat.id, input, headers, controller.signal);
        if (controller.signal.aborted) return false;
        setChats((list) => list.map((item) => item.id === updated.id ? updated : item));
        setChat({ ...chat, ...updated });
        notify(kind === "settings" ? "Impostazioni salvate" : updated.isShared ? "Condivisione aggiornata" : "Chat privata");
      }
      return true;
    } catch (error) {
      if (controller.signal.aborted) return false;
      if (error instanceof SessionExpired) { expire(); return false; }
      throw new Error(errorText(error));
    } finally {
      if (operation.current === controller) operation.current = null;
    }
  }

  const pending = sending && (sending.target === view ||
    (view.kind === "chat" && sending.target.kind === "chat" && sending.target.id === view.id)) ? sending.text : "";

  return {
    auth, account, starting, authBusy, authError, signIn, signOut,
    profile, chats, loaded, listError, retryList: () => setListAttempt((attempt) => attempt + 1),
    view, focusVersion, chat, loadingChat, detailError, openChat, startDraft, backToSessions, continueInNewChat,
    draft, setDraft, draftSettings, contextWarning, sendBlocked: Boolean(contextFull || draftTooLong || !context),
    pending, sending: Boolean(sending), failures, send, save, toast, notify,
    dismissToast: (key: number) => setToast((current) => current?.key === key ? undefined : current),
  };
}
