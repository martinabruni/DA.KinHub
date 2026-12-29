import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowUpRight, Check, ChevronRight, Ellipsis, Grid2X2, LayoutPanelLeft, LockKeyhole,
  MessageCircle, Monitor, PanelsTopLeft, Pencil, Plus, RotateCcw, Share2, Smartphone, Sparkles, Trash2, X } from "lucide-react";
import { Dialog, DropdownMenu } from "radix-ui";
import { Button } from "@/components/ui/button";
import { Account, Audience, Avatar, ChatMessage, KinMark, SendButton, TopicIcon } from "./chat-components";
import { answerDemo, demoPrompts, familyMembers, initialItems, people, seedChats,
  type DemoChat } from "./chat-demo";

const layouts = {
  taccuino: { label: "Taccuino", Icon: LayoutPanelLeft, description: "Le conversazioni restano a fianco della chat, sempre a portata di mano." },
  schede: { label: "A schede", Icon: PanelsTopLeft, description: "Le chat scorrono in alto, lasciando tutta la larghezza ai messaggi." },
  bacheca: { label: "Bacheca", Icon: Grid2X2, description: "Si parte dalle conversazioni: aprine una per entrare nella chat a tutto schermo." },
};
type Layout = keyof typeof layouts;
type Edit = { kind: "share" | "rename" | "delete"; chat: DemoChat };

function initialLayout(): Layout {
  const variant = new URLSearchParams(location.search).get("variant");
  return variant === "schede" || variant === "bacheca" ? variant : "taccuino";
}

export function ChatCanvas() {
  const [layout, setLayout] = useState(initialLayout);
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [chats, setChats] = useState(seedChats);
  const [activeId, setActiveId] = useState<string | undefined>(seedChats[0].id);
  const [directory, setDirectory] = useState(() => initialLayout() === "bacheca");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [items, setItems] = useState(initialItems);
  const [pendingId, setPendingId] = useState<string>();
  const [edit, setEdit] = useState<Edit>();
  const [notice, setNotice] = useState("");
  const replyTimer = useRef<number>(undefined);
  const nextId = useRef(0);
  const transcript = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const actions = useRef<HTMLButtonElement>(null);
  const share = useRef<HTMLButtonElement>(null);
  const directoryHeading = useRef<HTMLHeadingElement>(null);
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const dialog = useRef<HTMLDivElement>(null);

  const active = chats.find((chat) => chat.id === activeId);
  const ownsChat = active?.owner === "ada";

  useEffect(() => () => window.clearTimeout(replyTimer.current), []);
  useEffect(() => {
    const scroll = transcript.current;
    if (scroll) scroll.scrollTop = scroll.scrollHeight;
  }, [active, pendingId, directory]);

  function chooseLayout(next: Layout) {
    const url = new URL(location.href);
    url.searchParams.set("variant", next);
    history.replaceState(null, "", url);
    setLayout(next);
    setDirectory(next === "bacheca");
  }

  function openDirectory() {
    setDirectory(true);
    requestAnimationFrame(() => directoryHeading.current?.focus({ preventScroll: true }));
  }

  function openChat(id: string) {
    setActiveId(id);
    setDirectory(false);
    setNotice("");
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  }

  function createChat() {
    const id = `demo-${++nextId.current}`;
    setChats((current) => [{ id, title: "Nuova chat", topic: "ideas", owner: "ada", sharedWith: [], messages: [] }, ...current]);
    openChat(id);
    requestAnimationFrame(() => composer.current?.focus({ preventScroll: true }));
  }

  function reset() {
    window.clearTimeout(replyTimer.current);
    setPendingId(undefined);
    setChats(seedChats);
    setActiveId(seedChats[0].id);
    setDirectory(layout === "bacheca");
    setDrafts({});
    setItems(initialItems);
    setNotice("Demo ripristinata.");
  }

  function send(text: string) {
    const question = text.trim();
    if (!active || !ownsChat || !question || pendingId) return;
    const id = active.id;
    const reply = answerDemo(question, items);
    const append = (message: DemoChat["messages"][number]) => {
      setChats((current) => current.map((chat) => chat.id === id ? { ...chat, messages: [...chat.messages, message] } : chat));
    };
    append({ author: "you", text: question });
    setDrafts((current) => ({ ...current, [id]: "" }));
    setPendingId(id);
    replyTimer.current = window.setTimeout(() => {
      append({ author: "assistant", text: reply.text });
      setItems(reply.items);
      setPendingId(undefined);
    }, 750);
  }

  function openEdit(kind: Edit["kind"], chat: DemoChat) {
    editTrigger.current = kind === "share" ? share.current : actions.current;
    setNotice("");
    setEdit({ kind, chat });
  }

  function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!edit) return;
    const { chat, kind } = edit;
    const form = new FormData(event.currentTarget);
    if (kind === "delete") {
      const remaining = chats.filter(({ id }) => id !== chat.id);
      if (pendingId === chat.id) {
        window.clearTimeout(replyTimer.current);
        setPendingId(undefined);
      }
      setChats(remaining);
      setActiveId(remaining[0]?.id);
      setDirectory(true);
      editTrigger.current = null;
      setNotice(`«${chat.title}» eliminata.`);
    }
    if (kind === "rename") {
      const title = String(form.get("title") ?? "").trim();
      if (!title) return;
      setChats((current) => current.map((item) => item.id === chat.id ? { ...item, title } : item));
      setNotice("Nome aggiornato.");
    }
    if (kind === "share") {
      const sharedWith = familyMembers.filter((person) => form.getAll("members").includes(person));
      setChats((current) => current.map((item) => item.id === chat.id ? { ...item, sharedWith } : item));
      setNotice(sharedWith.length ? "Condivisione aggiornata." : "La chat ora è privata.");
    }
    setEdit(undefined);
  }

  const draft = active ? drafts[active.id] ?? "" : "";
  const dialogTitle = edit && { share: "Condividi chat", rename: "Rinomina chat", delete: "Eliminare la chat?" }[edit.kind];

  return <section id="canvas" className="ds-section ds-canvas" aria-labelledby="canvas-title">
    <div className="ds-section-heading">
      <div>
        <h2 id="canvas-title">La chat, in pratica</h2>
        <p>Tre modi di organizzare le stesse chat. Provali su desktop e su telefono.</p>
      </div>
      <span className="ds-live"><span aria-hidden="true" /> Prototipo interattivo</span>
    </div>
    <div className="ds-stage">
      <div className="ds-toolbar">
        <div className="ds-segment ds-layouts" role="group" aria-label="Layout della chat">
          {(Object.keys(layouts) as Layout[]).map((id) => {
            const { label, Icon } = layouts[id];
            return <button type="button" key={id} aria-pressed={layout === id} onClick={() => chooseLayout(id)}>
              <Icon aria-hidden="true" />{label}
            </button>;
          })}
        </div>
        <div className="ds-segment ds-devices" role="group" aria-label="Dispositivo">
          <button type="button" aria-pressed={device === "desktop"} aria-label="Desktop" title="Desktop" onClick={() => setDevice("desktop")}><Monitor aria-hidden="true" /></button>
          <button type="button" aria-pressed={device === "mobile"} aria-label="Telefono" title="Telefono" onClick={() => setDevice("mobile")}><Smartphone aria-hidden="true" /></button>
        </div>
      </div>
      <div className="ds-board">
        <div className="ds-device" data-device={device}>
          <div className="ds-app" data-layout={layout} data-directory={directory || !active}>
            <header className="ds-app-bar">
              <span className="ds-brand"><KinMark /> KinHub</span>
              <div className="ds-app-tools">
                <Button className="ds-button ds-primary ds-quick-new" layout="icon" aria-label="Nuova chat"
                  title="Nuova chat" onClick={createChat}><Plus aria-hidden="true" /></Button>
                <Account />
              </div>
            </header>
            <div className="ds-workspace">
              <aside className="ds-chat-list" aria-labelledby="chat-list-title">
                <div className="ds-list-heading">
                  <h3 id="chat-list-title" ref={directoryHeading} tabIndex={-1}>Le conversazioni</h3>
                  <Button className="ds-button ds-primary ds-new" onClick={createChat}><Plus aria-hidden="true" /> Nuova chat</Button>
                </div>
                {chats.length ? <ul>
                  {chats.map((chat) => <li key={chat.id}>
                    <button className="ds-chat-item" type="button" aria-current={activeId === chat.id ? "true" : undefined} onClick={() => openChat(chat.id)}>
                      <TopicIcon topic={chat.topic} />
                      <span className="ds-chat-item-label"><strong>{chat.title}</strong><Audience chat={chat} compact /></span>
                      <ChevronRight className="ds-list-chevron" aria-hidden="true" />
                    </button>
                  </li>)}
                </ul> : <p className="ds-list-empty">Qui trovi le chat che crei o che la famiglia condivide con te.</p>}
              </aside>
              {active && <section className="ds-conversation" aria-labelledby="demo-chat-title">
                <header className="ds-chat-header">
                  <Button className="ds-button ds-quiet ds-back" variant="ghost" layout="icon" aria-label="Torna alle conversazioni" title="Le conversazioni" onClick={openDirectory}>
                    <ArrowLeft aria-hidden="true" />
                  </Button>
                  <TopicIcon topic={active.topic} />
                  <div className="ds-chat-title">
                    <h3 id="demo-chat-title" tabIndex={-1} ref={heading}>{active.title}</h3>
                    <Audience chat={active} />
                  </div>
                  {ownsChat && <div className="ds-chat-actions">
                    <Button className="ds-button ds-outline ds-share" variant="outline" aria-label="Condividi chat" title="Condividi chat" ref={share}
                      onClick={() => openEdit("share", active)}>
                      <Share2 aria-hidden="true" /><span>Condividi</span>
                    </Button>
                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger asChild>
                        <Button className="ds-button ds-quiet" variant="ghost" layout="icon" aria-label="Azioni della chat" title="Azioni della chat" ref={actions}><Ellipsis aria-hidden="true" /></Button>
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content className="ds-menu" align="end" sideOffset={6} onCloseAutoFocus={(event) => {
                          if (editTrigger.current) event.preventDefault();
                        }}>
                          <DropdownMenu.Item onSelect={() => openEdit("rename", active)}><Pencil aria-hidden="true" /> Rinomina</DropdownMenu.Item>
                          <DropdownMenu.Item className="ds-danger-text" onSelect={() => openEdit("delete", active)}><Trash2 aria-hidden="true" /> Elimina chat</DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                  </div>}
                </header>
                <div className="ds-transcript" key={active.id} ref={transcript} tabIndex={0} role="log" aria-label="Messaggi della chat">
                  <div className="ds-thread">
                    {active.messages.length ? <>
                      <div className="ds-date"><span>Oggi</span></div>
                      {active.messages.map((message, index) => <ChatMessage key={index} message={message} />)}
                    </> : <div className="ds-empty">
                      <span className="ds-empty-sticker"><MessageCircle aria-hidden="true" /><Sparkles aria-hidden="true" /></span>
                      <h4>Da dove cominciamo?</h4>
                      <p>Chiedi a KinHub quali attività restano o aggiorna la lista di casa.</p>
                      <div className="ds-prompts">
                        {demoPrompts.slice(0, 2).map((prompt) => <button key={prompt} type="button" disabled={!!pendingId} onClick={() => send(prompt)}>
                          {prompt}<ArrowUpRight aria-hidden="true" />
                        </button>)}
                      </div>
                    </div>}
                    {pendingId === active.id && <p className="ds-waiting"><Sparkles aria-hidden="true" /> KinHub sta preparando la risposta…</p>}
                  </div>
                </div>
                {ownsChat ? <form className="ds-composer" onSubmit={(event) => { event.preventDefault(); send(draft); }}>
                  <div>
                    <textarea aria-label="Scrivi un messaggio" ref={composer} rows={1} placeholder="Scrivi a KinHub…" maxLength={400} value={draft}
                      onChange={(event) => {
                        const text = event.target.value;
                        setDrafts((current) => ({ ...current, [active.id]: text }));
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                          event.preventDefault();
                          event.currentTarget.form?.requestSubmit();
                        }
                      }} />
                    <SendButton disabled={!draft.trim() || !!pendingId} />
                  </div>
                  <p>{pendingId ? "Attendi la risposta prima di inviare un altro messaggio." : "Chiedi, aggiungi o aggiorna la lista di casa."}</p>
                </form> : <div className="ds-readonly"><LockKeyhole aria-hidden="true" /> Sola lettura · Chat di {people[active.owner].shortName}</div>}
              </section>}
            </div>
          </div>
        </div>
      </div>
      <div className="ds-stage-caption">
        <p><strong>{layouts[layout].label}.</strong> {layouts[layout].description}</p>
        <button type="button" onClick={reset}><RotateCcw aria-hidden="true" /> Ripristina demo</button>
      </div>
    </div>
    <p className="ds-feedback" role="status">{notice && <><Check aria-hidden="true" />{notice}</>}</p>
    <details className="ds-demo-notes">
      <summary>Come provare la demo</summary>
      <p>Nel canvas sei Ada Rossi. «Progetti di casa» è condivisa, «Idee per il weekend» è privata e «Pranzo di domenica» è condivisa da Nora in sola lettura. Puoi creare, rinominare, condividere ed eliminare le tue chat.</p>
      <p>Prova a consultare e aggiornare la lista con questi messaggi:</p>
      <ul>{demoPrompts.map((prompt) => <li key={prompt}>«{prompt}»</li>)}</ul>
      <p>I dati sono di esempio: le modifiche valgono solo in questo canvas e si azzerano ricaricando la pagina.</p>
    </details>

    <Dialog.Root open={!!edit} onOpenChange={(open) => { if (!open) setEdit(undefined); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="ds-overlay" />
        <Dialog.Content className="ds-dialog" ref={dialog} onOpenAutoFocus={(event) => {
          const target = dialog.current?.querySelector<HTMLElement>("[data-edit-focus]");
          if (target) {
            event.preventDefault();
            target.focus();
          }
        }} onCloseAutoFocus={(event) => {
          event.preventDefault();
          const target = editTrigger.current;
          editTrigger.current = null;
          if (target?.getClientRects().length) target.focus();
          else directoryHeading.current?.focus();
        }}>
          {edit && <>
            <Dialog.Title>{dialogTitle}</Dialog.Title>
            <Dialog.Description>
              {edit.kind === "share" && <>Scegli chi può leggere tutta la cronologia di «{edit.chat.title}».</>}
              {edit.kind === "rename" && <>Scegli un nome per la conversazione.</>}
              {edit.kind === "delete" && <>«{edit.chat.title}» e i suoi messaggi verranno eliminati{edit.chat.sharedWith.length ? " anche per chi vi ha accesso" : ""}. Non puoi annullare questa azione.</>}
            </Dialog.Description>
            <Dialog.Close asChild><Button className="ds-button ds-quiet ds-dialog-close" variant="ghost" layout="icon" aria-label="Chiudi"><X aria-hidden="true" /></Button></Dialog.Close>
            <form key={`${edit.kind}-${edit.chat.id}`} onSubmit={saveEdit}>
              {edit.kind === "share" && <fieldset className="ds-sharing">
                <legend className="sr-only">Membri della famiglia</legend>
                {familyMembers.map((person) => <label key={person}>
                  <Avatar person={person} />
                  <span><strong>{people[person].name}</strong><small>Può leggere</small></span>
                  <input type="checkbox" name="members" value={person} defaultChecked={edit.chat.sharedWith.includes(person)}
                    data-edit-focus={person === familyMembers[0] ? "" : undefined} />
                </label>)}
              </fieldset>}
              {edit.kind === "rename" && <label className="ds-name-field">Nome della chat
                <input name="title" defaultValue={edit.chat.title} maxLength={60} required pattern=".*\S.*" data-edit-focus="" />
              </label>}
              <div className="ds-dialog-actions">
                <Dialog.Close asChild><Button className="ds-button ds-outline" variant="outline" data-edit-focus={edit.kind === "delete" ? "" : undefined}>Annulla</Button></Dialog.Close>
                <Button className={`ds-button ${edit.kind === "delete" ? "ds-danger" : "ds-primary"}`} type="submit">
                  {edit.kind === "delete" ? "Elimina chat" : "Salva modifiche"}
                </Button>
              </div>
            </form>
          </>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </section>;
}
