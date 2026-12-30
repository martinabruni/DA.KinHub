import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import type { ChatPerson } from "../../shared/conversations";
import { AppMark, Button, Composer, Modal, Notice, ScreenHeader, SessionRow } from "./design-system/components";
import { Icon, TopicIcon } from "./design-system/icons";
import { SessionExpired } from "./auth";

type Role = "owner" | "member";
type FamilyMember = ChatPerson & { email: string | null; role: Role; photoUrl: string | null };
export type Family = { id: string; name: string; myRole: Role; members: FamilyMember[]; ownershipSetupRequired?: boolean };
type Invitation = { token: string; url: string; expiresAt: string; email: string };
type JoinRequest = { id: string; name: string; verifiedEmail: string | null; invitedEmail: string; createdAt: string };
type FamilyChat = {
  id: string;
  familyId: string;
  title: string;
  messages: Array<{ id: string; author: "user" | "assistant"; authorId: string | null; text: string; createdAt: string }>;
  context?: { limit: number; used: number };
};
type Account = { headers(): Promise<Record<string, string>> };
type FamilyProps = { account: Account; onExpired(): void; onBack(): void; currentUserId?: string; onOpenChat?(): void };

class FamilyRequestError extends Error {
  constructor(message: string, readonly code?: string) { super(message); }
}

const errorMessages: Record<string, string> = {
  INVITATION_INVALID: "Il link di invito non è valido.",
  FAMILY_INVITATION_INVALID: "Il link di invito non è valido.",
  INVITATION_EXPIRED: "Questo invito è scaduto. Chiedi al proprietario di crearne uno nuovo.",
  FAMILY_INVITATION_EXPIRED: "Questo invito è scaduto. Chiedi al proprietario di crearne uno nuovo.",
  INVITATION_USED: "Questo invito è già stato utilizzato.",
  FAMILY_INVITATION_USED: "Questo invito è già stato utilizzato. Chiedi al proprietario di verificare la richiesta o creare un nuovo invito.",
  FAMILY_EXISTS: "Fai già parte di una famiglia.",
  INVITATION_EMAIL_MISMATCH: "L’invito non corrisponde all’identità Microsoft con cui hai effettuato l’accesso.",
  FAMILY_INVITATION_EMAIL_MISMATCH: "L’invito non corrisponde all’identità Microsoft con cui hai effettuato l’accesso.",
  FAMILY_INVITATION_EMAIL_UNVERIFIED: "Microsoft non ha fornito un indirizzo email verificato per questo account. Chiedi al proprietario un metodo di verifica approvato.",
  FAMILY_NOT_FOUND: "Non fai parte di una famiglia oppure non hai più accesso alla chat familiare.",
  INVALID_REQUEST: "Controlla i dati inseriti e riprova.",
  CHAT_BUSY: "È già in corso una risposta per questa chat. Riprova tra poco.",
  CHAT_CONTEXT_LIMIT: "La chat della famiglia ha raggiunto il limite di contesto.",
  LAST_OWNER: "Non puoi rimuovere o lasciare l’ultimo proprietario. Assegna prima il ruolo a un altro membro.",
  FAMILY_LAST_OWNER: "Non puoi rimuovere o lasciare l’ultimo proprietario. Assegna prima il ruolo a un altro membro.",
  ACCESS_DENIED: "Non hai i permessi per eseguire questa azione.",
};

async function request<T>(path: string, account: Account, init: RequestInit = {}, signal?: AbortSignal): Promise<T> {
  const headers = await account.headers();
  const response = await fetch(path, {
    ...init,
    headers: { ...headers, ...(init.body && { "Content-Type": "application/json" }), ...init.headers },
    cache: "no-store",
    redirect: "error",
    signal,
  });
  if (response.status === 401) throw new SessionExpired();
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const code = typeof body?.error?.code === "string" ? body.error.code : undefined;
    throw new FamilyRequestError(errorMessages[code ?? ""] ?? (typeof body?.error?.message === "string"
      ? body.error.message : "La richiesta non è riuscita. Riprova."), code);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

const familyApi = {
  get: async (account: Account, signal?: AbortSignal) =>
    (await request<{ family: Family | null }>("/api/family", account, {}, signal)).family,
  create: async (name: string, account: Account) =>
    (await request<{ family: Family }>("/api/family", account, { method: "POST", body: JSON.stringify({ name }) })).family,
  rename: async (name: string, account: Account) =>
    (await request<{ family: Family }>("/api/family", account, { method: "PATCH", body: JSON.stringify({ name }) })).family,
  invite: async (email: string, account: Account) =>
    (await request<{ invitation: Invitation }>("/api/family/invitations", account, {
      method: "POST", body: JSON.stringify({ email }),
    })).invitation,
  accept: async (token: string, account: Account) =>
    request<{ family: Family | null; joinRequest?: { id: string; status: "pending" } }>("/api/family/invitations/accept", account, {
      method: "POST", body: JSON.stringify({ token }),
    }),
  chat: (account: Account, signal?: AbortSignal) =>
    request<FamilyChat>("/api/family/chat", account, {}, signal),
  sendChat: (message: string, requestId: string, account: Account) =>
    request<{ answer: string; chat: FamilyChat; context: { limit: number; used: number } }>("/api/family/chat/messages", account, {
      method: "POST", body: JSON.stringify({ message, requestId }),
    }),
  setRole: (userId: string, role: Role, account: Account) =>
    request<void>(`/api/family/members/${encodeURIComponent(userId)}`, account, {
      method: "PATCH", body: JSON.stringify({ role }),
    }),
  remove: (userId: string, account: Account) =>
    request<void>(`/api/family/members/${encodeURIComponent(userId)}`, account, { method: "DELETE" }),
  leave: (account: Account) => request<void>("/api/family/membership", account, { method: "DELETE" }),
  joinRequests: async (account: Account, signal?: AbortSignal) =>
    (await request<{ requests: JoinRequest[] }>("/api/family/join-requests", account, {}, signal)).requests,
  approveJoinRequest: async (requestId: string, account: Account) =>
    (await request<{ family: Family }>(`/api/family/join-requests/${encodeURIComponent(requestId)}/approve`, account, {
      method: "POST", body: JSON.stringify({}),
    })).family,
  rejectJoinRequest: (requestId: string, account: Account) =>
    request<void>(`/api/family/join-requests/${encodeURIComponent(requestId)}`, account, { method: "DELETE" }),
};

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => [...part][0]).join("").toLocaleUpperCase("it") || "?";
}

function FamilyMemberTable({ members, family, currentUserId, busy, onRole, onRemove }: {
  members: FamilyMember[];
  family: Family;
  currentUserId?: string;
  busy: boolean;
  onRole(userId: string, role: Role): void;
  onRemove(member: FamilyMember): void;
}) {
  const canManage = family.myRole === "owner" && Boolean(currentUserId);
  return <div className="family-table-scroll" role="region" aria-label="Membri della famiglia" tabIndex={0}>
    <table className="family-table">
      <thead><tr><th scope="col">Foto</th><th scope="col">Nome</th><th scope="col">Email</th><th scope="col">Ruolo</th>{canManage && <th scope="col">Azioni</th>}</tr></thead>
      <tbody>{members.map((member) => <tr key={member.id}>
        <td><span className="family-avatar" role="img" aria-label={member.name}>{member.photoUrl
          ? <img src={member.photoUrl} alt="" /> : initials(member.name)}</span></td>
        <th scope="row">{member.name}{member.id === currentUserId ? " (tu)" : ""}</th>
        <td>{member.email ?? "—"}</td>
        <td>{canManage && member.id !== currentUserId ? <label className="sr-only" htmlFor={`role-${member.id}`}>Ruolo di {member.name}</label> : null}
          {canManage && member.id !== currentUserId ? <select id={`role-${member.id}`} value={member.role} disabled={busy}
            onChange={(event) => onRole(member.id, event.currentTarget.value as Role)}>
            <option value="owner">Proprietario</option><option value="member">Membro</option>
          </select> : member.role === "owner" ? "Proprietario" : "Membro"}</td>
        {canManage && <td>{member.id !== currentUserId && <Button variant="danger" disabled={busy}
          onClick={() => onRemove(member)}>Rimuovi</Button>}</td>}
      </tr>)}</tbody>
    </table>
  </div>;
}

export function FamilyPage({ account, onExpired, onBack, currentUserId, onOpenChat }: FamilyProps) {
  const [family, setFamily] = useState<Family | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<"invite" | "confirm" | "rename" | undefined>();
  const [target, setTarget] = useState<FamilyMember>();
  const [targetRequest, setTargetRequest] = useState<JoinRequest>();
  const [joinRequests, setJoinRequests] = useState<JoinRequest[]>([]);
  const [joinRequestError, setJoinRequestError] = useState("");
  const [email, setEmail] = useState("");
  const [invitation, setInvitation] = useState<Invitation>();
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState("");
  const nameId = useId();
  const emailId = useId();

  useEffect(() => {
    const controller = new AbortController();
    void familyApi.get(account, controller.signal).then(setFamily).catch((reason: unknown) => {
      if (controller.signal.aborted) return;
      if (reason instanceof SessionExpired) onExpired();
      else setError(reason instanceof Error ? reason.message : "Impossibile caricare la famiglia.");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [account]);

  useEffect(() => {
    if (!family || family.myRole !== "owner" || family.ownershipSetupRequired) {
      setJoinRequests([]);
      setJoinRequestError("");
      return;
    }
    const controller = new AbortController();
    void familyApi.joinRequests(account, controller.signal).then(setJoinRequests).catch((reason: unknown) => {
      if (controller.signal.aborted) return;
      if (reason instanceof SessionExpired) onExpired();
      else setJoinRequestError(reason instanceof Error ? reason.message : "Impossibile caricare le richieste di ingresso.");
    });
    return () => controller.abort();
  }, [account, family?.id, family?.myRole, family?.ownershipSetupRequired]);

  async function perform(action: () => Promise<void>, success?: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      if (success) setNotice(success);
    } catch (reason) {
      if (reason instanceof SessionExpired) onExpired();
      else setError(reason instanceof Error ? reason.message : "La richiesta non è riuscita. Riprova.");
    } finally { setBusy(false); }
  }

  async function createFamily(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = name.trim();
    if (!value) { setError("Inserisci un nome per la famiglia."); return; }
    await perform(async () => { setFamily(await familyApi.create(value, account)); setCreating(false); }, "Famiglia creata.");
  }

  async function createInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await perform(async () => {
      const created = await familyApi.invite(email.trim(), account);
      const url = new URL(created.url, window.location.origin);
      if (url.origin !== window.location.origin) throw new Error("Il link generato non appartiene a questo sito.");
      url.pathname = "/invites";
      url.search = "";
      url.hash = new URLSearchParams({ token: created.token }).toString();
      setInvitation({ ...created, url: url.href });
      setCopied(false);
    });
  }

  async function copyInvitation() {
    if (!invitation) return;
    try {
      await navigator.clipboard.writeText(invitation.url);
      setCopied(true);
    } catch { setError("Non è stato possibile copiare il link. Selezionalo e copialo manualmente."); }
  }

  if (loading) return <section className="screen settings-screen">
    <ScreenHeader title="Famiglia"><Button variant="ghost" icon="back" aria-label="Torna alle impostazioni" onClick={onBack} /></ScreenHeader>
    <p className="center-content muted" role="status">Caricamento della famiglia…</p>
  </section>;

  if (!family && !creating) return <section className="screen settings-screen">
    <ScreenHeader title="Famiglia"><Button variant="ghost" icon="back" aria-label="Torna alle impostazioni" onClick={onBack} /></ScreenHeader>
    {error ? <div className="center-content"><Notice tone="error">{error}</Notice><Button variant="outline" onClick={() => window.location.reload()}>Riprova</Button></div> :
      <div className="family-empty"><TopicIcon topic="lists" /><Button onClick={() => { setError(""); setCreating(true); }}>Crea una nuova famiglia</Button></div>}
  </section>;

  if (!family) return <section className="screen settings-screen">
    <ScreenHeader title="Crea una nuova famiglia"><Button variant="ghost" icon="back" aria-label="Torna indietro" onClick={() => { setCreating(false); setError(""); }} /></ScreenHeader>
    <form className="family-form" onSubmit={(event) => void createFamily(event)}>
      <label className="field" htmlFor={nameId}>Nome della famiglia
        <input id={nameId} autoFocus required maxLength={80} value={name} disabled={busy}
          onChange={(event) => setName(event.currentTarget.value)} />
      </label>
      {error && <Notice tone="error">{error}</Notice>}
      <Button type="submit" disabled={busy || !name.trim()}>{busy ? "Creazione…" : "Crea famiglia"}</Button>
    </form>
  </section>;

  const isOwner = family.myRole === "owner";
  const hasOtherOwner = Boolean(currentUserId) && family.members.some((member) => member.role === "owner" && member.id !== currentUserId);
  return <section className="screen settings-screen family-screen">
    <ScreenHeader title={family.name}>
      <Button variant="ghost" icon="back" aria-label="Torna alle impostazioni" onClick={onBack} />
    </ScreenHeader>
    <div className="family-actions">
      {onOpenChat && <Button variant="outline" onClick={onOpenChat}>Apri chat della famiglia</Button>}
      {isOwner ? <>
        <Button variant="outline" onClick={() => { setName(family.name); setError(""); setModal("rename"); }}>Rinomina famiglia</Button>
        <Button icon="plus" onClick={() => { setModal("invite"); setInvitation(undefined); setEmail(""); setError(""); }}>Invita un membro</Button>
        {hasOtherOwner && <Button variant="danger" onClick={() => setModal("confirm")}>Abbandona famiglia</Button>}
      </>
        : <Button variant="danger" onClick={() => setModal("confirm")}>Abbandona famiglia</Button>}
    </div>
    {isOwner && joinRequestError && <Notice tone="error">{joinRequestError}</Notice>}
    {isOwner && joinRequests.length > 0 && <section className="family-join-requests" aria-labelledby="join-requests-title">
      <h2 id="join-requests-title" className="type-section">Richieste di ingresso</h2>
      <Notice tone="warning">Prima di approvare, verifica la persona invitata tramite un canale affidabile: il link condiviso non prova da solo la sua identità.</Notice>
      <ul>{joinRequests.map((request) => <li key={request.id} className="family-join-request">
        <div><strong>{request.name}</strong><span>{request.verifiedEmail ?? request.invitedEmail}</span>
          <small className="muted">Richiesta del {new Date(request.createdAt).toLocaleString("it")}</small></div>
        <div className="family-actions">
          <Button disabled={busy} onClick={() => void perform(async () => {
            setFamily(await familyApi.approveJoinRequest(request.id, account));
            setJoinRequests((current) => current.filter(({ id }) => id !== request.id));
          }, "Richiesta approvata.")}>Approva</Button>
          <Button variant="danger" disabled={busy} onClick={() => { setTargetRequest(request); setTarget(undefined); setModal("confirm"); }}>Rifiuta</Button>
        </div>
      </li>)}</ul>
    </section>}
    {family.ownershipSetupRequired && <div className="family-ownership-notice">
      <Notice tone="warning">Questa famiglia esistente non ha un proprietario verificato. L’accesso attuale è stato mantenuto; contatta l’assistenza per una verifica amministrativa. Nessun membro può assegnarsi il ruolo di proprietario.</Notice>
    </div>}
    {error && <Notice tone="error">{error}</Notice>}
    {notice && <Notice tone="success">{notice}</Notice>}
    <FamilyMemberTable members={family.members} family={family} currentUserId={currentUserId} busy={busy}
      onRole={(userId, role) => void perform(async () => {
        await familyApi.setRole(userId, role, account);
        setFamily((current) => current && ({ ...current, members: current.members.map((member) => member.id === userId ? { ...member, role } : member) }));
      }, "Ruolo aggiornato.")}
      onRemove={(member) => { setTarget(member); setModal("confirm"); }} />
    {modal === "invite" && <Modal title={invitation ? "Invito creato" : "Invita un membro"} busy={busy} onDismiss={() => { setModal(undefined); setInvitation(undefined); }}>
      {invitation ? <div className="family-invite-result">
        <p>Condividi questo link con <strong>{invitation.email}</strong>. È monouso e scade il {new Date(invitation.expiresAt).toLocaleString("it")}.</p>
        <label className="field">Link di invito<input readOnly value={invitation.url} onFocus={(event) => event.currentTarget.select()} /></label>
        <Button onClick={() => void copyInvitation()}>{copied ? "Link copiato" : "Copia link"}</Button>
      </div> : <form className="modal-form" onSubmit={(event) => void createInvitation(event)}>
        <label className="field" htmlFor={emailId}>Email della persona invitata
          <input id={emailId} type="email" autoComplete="email" required maxLength={254} value={email} disabled={busy}
            onChange={(event) => setEmail(event.currentTarget.value)} />
        </label>
        <p>Non verrà inviata alcuna email. Condividerai tu il link generato.</p>
        {error && <Notice tone="error">{error}</Notice>}
        <Button type="submit" disabled={busy}>{busy ? "Creazione invito…" : "Crea invito"}</Button>
      </form>}
    </Modal>}
    {modal === "rename" && <Modal title="Rinomina famiglia" busy={busy} onDismiss={() => { setModal(undefined); setError(""); }}>
      <form className="modal-form" onSubmit={(event) => {
        event.preventDefault();
        const value = name.trim();
        if (!value) { setError("Inserisci un nome per la famiglia."); return; }
        void perform(async () => {
          setFamily(await familyApi.rename(value, account));
          setModal(undefined);
        }, "Nome della famiglia aggiornato.");
      }}>
        <label className="field" htmlFor={nameId}>Nome della famiglia
          <input id={nameId} autoFocus required maxLength={80} value={name} disabled={busy}
            onChange={(event) => setName(event.currentTarget.value)} />
        </label>
        {error && <Notice tone="error">{error}</Notice>}
        <Button type="submit" disabled={busy || !name.trim()}>{busy ? "Salvataggio…" : "Salva"}</Button>
      </form>
    </Modal>}
    {modal === "confirm" && <Modal title={target ? "Rimuovere il membro?" : targetRequest ? "Rifiutare la richiesta?" : "Abbandonare la famiglia?"} busy={busy}
      onDismiss={() => { setModal(undefined); setTarget(undefined); setTargetRequest(undefined); }}>
      <p>{target ? `Rimuovere ${target.name} dalla famiglia? Perderà l’accesso alle risorse condivise.`
        : targetRequest ? `Rifiutare la richiesta di ingresso di ${targetRequest.name}?`
        : "Non avrai più accesso ai contenuti condivisi della famiglia."}</p>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="form-actions">
        <Button variant="outline" disabled={busy} onClick={() => { setModal(undefined); setTarget(undefined); setTargetRequest(undefined); }}>Annulla</Button>
        <Button variant="danger" disabled={busy} onClick={() => void perform(async () => {
          if (target) {
            await familyApi.remove(target.id, account);
            setFamily((current) => current && ({ ...current, members: current.members.filter(({ id }) => id !== target.id) }));
          } else if (targetRequest) {
            await familyApi.rejectJoinRequest(targetRequest.id, account);
            setJoinRequests((current) => current.filter(({ id }) => id !== targetRequest.id));
          } else {
            await familyApi.leave(account);
            setFamily(null);
          }
          setModal(undefined);
          setTarget(undefined);
          setTargetRequest(undefined);
        }, target ? "Membro rimosso." : targetRequest ? "Richiesta rifiutata." : "Hai abbandonato la famiglia.")}>
          {busy ? "Operazione…" : target ? "Rimuovi" : targetRequest ? "Rifiuta richiesta" : "Abbandona"}
        </Button>
      </div>
    </Modal>}
  </section>;
}

export function FamilyInvitePage({ account, onExpired, token, onBack, onConsumed }: FamilyProps & { token: string; onConsumed(): void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [accepted, setAccepted] = useState<Family>();
  const [joinPending, setJoinPending] = useState(false);
  async function accept() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await familyApi.accept(token, account);
      if (result.family) {
        onConsumed();
        setAccepted(result.family);
      }
      else if (result.joinRequest?.status === "pending") {
        onConsumed();
        setJoinPending(true);
      }
      else setError("La richiesta non ha restituito uno stato valido.");
    }
    catch (reason) {
      if (reason instanceof SessionExpired) onExpired();
      else {
        if (reason instanceof FamilyRequestError && [
          "INVITATION_INVALID", "FAMILY_INVITATION_INVALID", "INVITATION_EXPIRED", "FAMILY_INVITATION_EXPIRED",
          "INVITATION_USED", "FAMILY_INVITATION_USED", "FAMILY_INVITATION_EMAIL_MISMATCH", "FAMILY_EXISTS",
        ].includes(reason.code ?? "")) onConsumed();
        setError(reason instanceof Error ? reason.message : "Non è stato possibile accettare l’invito.");
      }
    } finally { setBusy(false); }
  }
  return <main className="settings-page">
    <section className="screen settings-screen">
      <ScreenHeader title={accepted ? "Invito accettato" : joinPending ? "Richiesta inviata" : "Invito alla famiglia"}>
        <Button variant="ghost" icon="back" aria-label="Torna indietro" onClick={onBack} />
      </ScreenHeader>
      <div className="family-invite-page">
        {accepted ? <><TopicIcon topic="lists" /><h2>{accepted.name}</h2><p>Ora fai parte della famiglia.</p><Button onClick={onBack}>Continua</Button></>
          : joinPending ? <><TopicIcon topic="lists" /><h2>Richiesta in attesa</h2>
            <p>La richiesta di ingresso è stata inviata al proprietario. La tua identità Microsoft resta collegata alla richiesta; non fai ancora parte della famiglia.</p>
            <Button onClick={onBack}>Torna a KinHub</Button></> :
          <><Icon name="share" /><p>Accetta l’invito per entrare nella famiglia. Il link è personale e utilizzabile una sola volta.</p>
            {error && <Notice tone="error">{error}</Notice>}
            <Button disabled={busy} onClick={() => void accept()}>{busy ? "Verifica invito…" : "Accetta invito"}</Button></>}
      </div>
    </section>
  </main>;
}

export function FamilyChatEntry({ account, onExpired, onOpen, selected = false }: {
  account: Account;
  onExpired(): void;
  onOpen(): void;
  selected?: boolean;
}) {
  const [family, setFamily] = useState<Family | null>();
  useEffect(() => {
    const controller = new AbortController();
    void familyApi.get(account, controller.signal).then(setFamily).catch((reason: unknown) => {
      if (!controller.signal.aborted && reason instanceof SessionExpired) onExpired();
    });
    return () => controller.abort();
  }, [account]);
  if (!family) return null;
  return <SessionRow title="Chat della famiglia" topic="lists" detail={family.name} selected={selected} onClick={onOpen} />;
}

export function FamilyChatPane({ account, onExpired, accountButton, currentUserId }: {
  account: Account;
  onExpired(): void;
  accountButton: ReactNode;
  currentUserId?: string;
}) {
  const [chat, setChat] = useState<FamilyChat>();
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState<{ text: string; id: string }>();

  useEffect(() => {
    const controller = new AbortController();
    void familyApi.chat(account, controller.signal).then(setChat).catch((reason: unknown) => {
      if (controller.signal.aborted) return;
      if (reason instanceof SessionExpired) onExpired();
      else setError(reason instanceof Error ? reason.message : "Impossibile caricare la chat della famiglia.");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [account]);

  async function send() {
    const text = draft.trim();
    if (!text || busy || text.length > 2000) return;
    setBusy(true);
    setError("");
    const requestId = attempt?.text === text ? attempt.id : crypto.randomUUID();
    setAttempt({ text, id: requestId });
    try {
      const result = await familyApi.sendChat(text, requestId, account);
      setChat({ ...result.chat, context: result.context });
      setDraft("");
      setAttempt(undefined);
    } catch (reason) {
      if (reason instanceof SessionExpired) onExpired();
      else setError(reason instanceof Error ? reason.message : "Non è stato possibile inviare il messaggio.");
    } finally { setBusy(false); }
  }

  const contextFull = Boolean(chat?.context && chat.context.used >= chat.context.limit);
  const noFamily = error.includes("famiglia") && !chat;
  return <div className="family-chat-body">
    {loading ? <p className="center-content muted" role="status">Caricamento della chat della famiglia…</p>
      : chat ? chat.messages.length ? <div className="chat-scroll" tabIndex={0} role="region" aria-label="Cronologia della chat di famiglia">
        <div className="transcript" role="log" aria-label="Messaggi della chat di famiglia" aria-relevant="additions text">
          {chat.messages.map((message) => <div className="bubble" data-speaker={message.author} key={message.id}>
            {message.author === "assistant" && <Icon name="spark" />}
            <p><span className="sr-only">{message.author === "assistant" ? "KinHub" : message.authorId === currentUserId ? "Tu" : "Membro della famiglia"}: </span>{message.text}</p>
          </div>)}
          {busy && <div className="bubble" data-speaker="user"><p>{draft.trim()}</p></div>}
        </div>
      </div> : <div className="center-content"><AppMark /><p>Inizia una conversazione condivisa con la famiglia.</p></div>
      : <div className="center-content"><Notice tone={noFamily ? "warning" : "error"}>{error || "Impossibile caricare la chat della famiglia."}</Notice>
        <Button variant="outline" onClick={() => window.location.assign("/settings/family")}>Apri Famiglia</Button></div>}
    {!chat && <div className="standalone-account">{accountButton}</div>}
    {chat && <>
      {contextFull && <Notice tone="warning">La chat della famiglia ha raggiunto il limite di contesto. Non è possibile inviare altri messaggi.</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      <Composer value={draft} onChange={(value) => setDraft(value)} onSend={() => void send()} account={accountButton}
        sending={busy} blocked={busy} sendBlocked={contextFull} />
    </>}
  </div>;
}
