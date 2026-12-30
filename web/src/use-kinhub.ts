import { useEffect, useRef, useState } from "react";
import type { ChatDetail, ChatProfile, ChatSummary } from "../../shared/conversations";
import { messages } from "../../shared/i18n";
import { initializeAuth, LoginError, SessionExpired } from "./auth";
import { ConversationFailure, conversationsApi } from "./conversation-api";
import type { ChatSettings } from "./kinhub-overlays";

type Auth = Awaited<ReturnType<typeof initializeAuth>>;
type View = { kind: "sessions" } | { kind: "draft"; settings: ChatSettings } | { kind: "chat"; id: string };
type FailedTurn = { id: number; after?: string; text: string; error: string };
const { clientErrors } = messages;
const initialSettings: ChatSettings = { title: "Nuova chat", topic: "lists" };

function errorText(error: unknown) {
  return error instanceof ConversationFailure ? error.message : clientErrors.network;
}

export function useKinHub() {
  const [auth, setAuth] = useState<Auth>();
  const [account, setAccount] = useState<Auth["current"]>(null);
  const [starting, setStarting] = useState(true);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [profile, setProfile] = useState<ChatProfile>();
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [listError, setListError] = useState("");
  const [listAttempt, setListAttempt] = useState(0);
  const [view, setView] = useState<View>({ kind: "sessions" });
  const [focusVersion, setFocusVersion] = useState(0);
  const [chat, setChat] = useState<ChatDetail>();
  const [loadingChat, setLoadingChat] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState<{ text: string; target: View }>();
  const [failures, setFailures] = useState<FailedTurn[]>([]);
  const [toast, setToast] = useState<{ key: number; text: string }>();

  const authInit = useRef<ReturnType<typeof initializeAuth>>(undefined);
  const generation = useRef(0);
  const detailRequest = useRef<AbortController | null>(null);
  const operation = useRef<AbortController | null>(null);
  const currentView = useRef(view);
  const afterSignIn = useRef(false);
  const unconfirmedChats = useRef(new Set<string>());
  const toastSequence = useRef(0);
  const attemptSequence = useRef(0);

  useEffect(() => {
    let active = true;
    authInit.current ??= initializeAuth();
    void authInit.current.then((client) => {
      if (active) { setAuth(client); setAccount(client.current); }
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
    setDraft("");
    setFailures([]);
    setToast(undefined);
  }

  function clearSession() {
    generation.current++;
    operation.current?.abort();
    operation.current = null;
    unconfirmedChats.current.clear();
    afterSignIn.current = false;
    setSending(undefined);
    setProfile(undefined);
    setChats([]);
    setLoaded(false);
    setListError("");
    navigate({ kind: "sessions" });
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
        setProfile(me);
        setChats(list);
        setLoaded(true);
        if (afterSignIn.current || !list.length) navigate({ kind: "draft", settings: initialSettings });
        afterSignIn.current = false;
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
      const session = await auth.login();
      afterSignIn.current = true;
      setAccount(session);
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
    clearSession();
    try { await account.logout(); }
    catch (error) { setAuthError(error instanceof LoginError ? error.message : clientErrors.signOut); }
    finally { setAuthBusy(false); }
  }

  function startDraft() {
    if (loaded) navigate({ kind: "draft", settings: initialSettings });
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

  function notify(text: string) {
    setToast({ key: ++toastSequence.current, text });
  }

  function confirmFirstSend(id: string) {
    if (unconfirmedChats.current.delete(id)) notify("Chat creata");
  }

  async function send() {
    const question = draft.trim();
    if (!question || question.length > 2000 || !account || operation.current ||
      (view.kind !== "draft" && !chat?.isOwned)) return;
    const controller = new AbortController();
    operation.current = controller;
    setSending({ text: question, target: view });
    setDraft("");
    setToast(undefined);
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
      if (view.kind === "draft") {
        selected = await conversationsApi.create(view.settings, headers, controller.signal);
        if (controller.signal.aborted) return;
        const created = selected;
        unconfirmedChats.current.add(created.id);
        setChats((list) => [created, ...list]);
        const target = { kind: "chat", id: created.id } as const;
        if (currentView.current === view) {
          showView(target);
          setChat(created);
        }
        setSending({ text: question, target });
      }
      if (!selected || controller.signal.aborted) return;
      const { messages: confirmed } = await conversationsApi.send(selected.id, question, headers, controller.signal);
      if (controller.signal.aborted) return;
      const updatedAt = confirmed.at(-1)?.createdAt ?? selected.updatedAt;
      const selectedId = selected.id;
      const existing = new Set(selected.messages.map(({ id }) => id));
      const messages = [...selected.messages, ...confirmed.filter(({ id }) => !existing.has(id))];
      showDetail({ ...selected, updatedAt, messages });
      setChats((list) => list.map((item) => item.id === selectedId ? { ...item, updatedAt } : item));
      confirmFirstSend(selectedId);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof SessionExpired) { expire(); return; }
      if (selected) {
        // Creation and sending use separate endpoints. Reconcile a lost send response
        // before restoring the composer so retrying does not duplicate a confirmed turn.
        try {
          const fresh = await conversationsApi.detail(selected.id, await account.headers(), controller.signal);
          if (controller.signal.aborted) return;
          showDetail(fresh);
          const existing = new Set(selected.messages.map(({ id }) => id));
          if (fresh.messages.some(({ id, author, text }) => !existing.has(id) && author === "user" && text === question)) {
            setChats((list) => list.map((item) => item.id === fresh.id ? fresh : item));
            confirmFirstSend(fresh.id);
            return;
          }
        } catch (recoveryError) {
          if (controller.signal.aborted) return;
          if (recoveryError instanceof SessionExpired) { expire(); return; }
        }
      }
      const current = currentView.current;
      if (selected ? current.kind === "chat" && current.id === selected.id : current === view) {
        setDraft(question);
        setFailures((turns) => [...turns, {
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
    if (view.kind === "draft" && kind === "settings") {
      showView({ ...view, settings: { ...settings, title } });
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
        setChats((list) => list.filter(({ id }) => id !== chat.id));
        navigate({ kind: "sessions" });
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
    view, focusVersion, chat, loadingChat, detailError, openChat, startDraft, backToSessions,
    draft, setDraft, pending, sending: Boolean(sending), failures, send, save, toast, dismissToast: () => setToast(undefined),
  };
}
