import { ArrowDown, ArrowUpRight, LockKeyhole, Plus, Share2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChatCanvas } from "./chat-canvas";
import { Account, Audience, Avatar, ChatMessage, KinMark, SendButton, TopicIcon } from "./chat-components";
import { seedChats } from "./chat-demo";

function FridgeMagnets() {
  return <svg className="ds-magnets" viewBox="0 0 425 280" fill="none" aria-hidden="true">
    <path d="M37 20v17M29 29h17m327 192v22m-11-11h22M394 50v13m-7-6h14M49 222v12m-6-6h12" stroke="#7552d7" strokeWidth="2.5" strokeLinecap="round" />
    <circle cx="386" cy="106" r="4" fill="#7953e0" />
    <circle cx="92" cy="37" r="3" fill="#7953e0" />
    <circle cx="315" cy="249" r="4" fill="#7953e0" />
    <g className="ds-magnet-chat" transform="translate(67 49) rotate(-8 105 70)">
      <path d="M42 8h136c23 0 39 15 39 38v61c0 23-16 38-39 38H82l-37 25 3-25h-6c-23 0-39-15-39-38V46C3 23 19 8 42 8Z" fill="#281958" />
      <path d="M40 1h136c23 0 39 15 39 38v61c0 23-16 38-39 38H80l-37 25 3-25h-6c-23 0-39-15-39-38V39C1 16 17 1 40 1Z" fill="#a88bf5" stroke="#281958" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M69 54v4m68-4v4" stroke="#281958" strokeWidth="9" strokeLinecap="round" />
      <path d="M83 76c8 17 34 17 42 0" stroke="#281958" strokeWidth="4" strokeLinecap="round" />
      <path d="M47 72h13m86 0h13" stroke="#f8c5e8" strokeWidth="6" strokeLinecap="round" />
    </g>
    <g transform="translate(272 117) rotate(13 44 43)">
      <path d="M45 6c5 20 9 26 19 34 10 5 21 6 24 11-2 5-15 5-24 13-9 7-14 20-19 33-5-13-10-26-19-33C17 56 4 56 2 51c3-5 14-6 24-11 10-8 14-14 19-34Z" fill="#281958" />
      <path d="M44 0c5 20 9 26 19 34 10 5 21 6 24 11-2 5-15 5-24 13-9 7-14 20-19 33-5-13-10-26-19-33C16 50 3 50 1 45c3-5 14-6 24-11C35 26 39 20 44 0Z" fill="#dfef83" stroke="#281958" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M35 44v2m18-2v2m-13 6c2 4 6 4 8 0" stroke="#281958" strokeWidth="2.7" strokeLinecap="round" />
    </g>
    <g transform="translate(183 173) rotate(12 60 39)">
      <path d="M32 6h69c18 0 31 13 31 30v7c0 18-13 30-31 30h-5l-2 17-22-17H32C14 73 1 61 1 43v-7C1 19 14 6 32 6Z" fill="#281958" />
      <path d="M32 1h69c18 0 31 13 31 30v7c0 18-13 30-31 30h-5l-2 17-22-17H32C14 68 1 56 1 38v-7C1 14 14 1 32 1Z" fill="#ffbfa9" stroke="#281958" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M66.5 49C63 46 50 38 50 30a8.6 8.6 0 0 1 16.5-3.5A8.6 8.6 0 0 1 83 30c0 8-13 16-16.5 19Z" fill="#a53e64" stroke="#281958" strokeWidth="2" strokeLinejoin="round" />
    </g>
  </svg>;
}

const palette = [
  { name: "Carta", token: "--ds-paper", hex: "#F9F8FF", role: "Sfondo" },
  { name: "Inchiostro", token: "--ds-ink", hex: "#221936", role: "Testi", light: true },
  { name: "Viola", token: "--ds-purple", hex: "#542DD0", role: "Azioni principali", light: true },
  { name: "Lilla", token: "--ds-lilac", hex: "#EDE5FF", role: "Selezione e condivisione" },
  { name: "Lime", token: "--ds-lime", hex: "#DFEF83", role: "Icone e accenti" },
  { name: "Pesca", token: "--ds-peach", hex: "#FFBFA9", role: "Icone e accenti" },
];

export function DesignSystemPreview() {
  return <>
    <a className="ds-skip" href="#canvas">Vai al canvas</a>
    <header className="ds-site-nav">
      <div className="ds-wrap">
        <a className="ds-brand" href="#inizio"><KinMark /> KinHub</a>
        <nav aria-label="Design system"><a href="#canvas">Canvas</a><a href="#componenti">Componenti</a></nav>
        <a className="ds-app-link" href="/">Apri la chat <ArrowUpRight aria-hidden="true" /></a>
      </div>
    </header>
    <main id="inizio">
      <section className="ds-hero ds-wrap" aria-labelledby="ds-title">
        <div>
          <p className="ds-eyebrow"><Sparkles aria-hidden="true" /> Design System</p>
          <h1 id="ds-title">La chat di casa.</h1>
          <p className="ds-hero-copy">Colorata come il frigo di famiglia. Semplice come lasciare un biglietto.</p>
          <a className="ds-hero-link" href="#canvas">Prova la chat <ArrowDown aria-hidden="true" /></a>
        </div>
        <FridgeMagnets />
      </section>
      <div className="ds-wrap">
        <ChatCanvas />
        <section id="componenti" className="ds-section ds-library" aria-labelledby="library-title">
          <div className="ds-section-heading">
            <div>
              <h2 id="library-title">I pezzi del design</h2>
              <p>Le stesse forme, icone e parole che trovi nel canvas.</p>
            </div>
          </div>
          <div className="ds-palette" aria-label="Palette della proposta">
            {palette.map(({ name, token, hex, role, light }) => <div key={name}>
              <div className="ds-swatch" data-light={light} style={{ backgroundColor: `var(${token})` }}><strong>{name}</strong><span>{hex}</span></div>
              <p>{role}</p>
            </div>)}
          </div>
          <div className="ds-specimens">
            <article>
              <h3>Chi sei e chi vede</h3>
              <p>Nome e avatar per riconoscere l’account; testo e icona per la visibilità.</p>
              <div className="ds-specimen ds-specimen-audience">
                <Account />
                <Audience chat={seedChats[1]} />
                <Audience chat={seedChats[0]} />
              </div>
            </article>
            <article>
              <h3>Azioni della chat</h3>
              <p>Viola per iniziare, contorno per condividere, rosso per confermare l’eliminazione.</p>
              <div className="ds-specimen ds-action-samples" inert aria-hidden="true">
                <Button className="ds-button ds-primary"><Plus /> Nuova chat</Button>
                <Button className="ds-button ds-outline" variant="outline"><Share2 /> Condividi</Button>
                <Button className="ds-button ds-danger" variant="destructive">Elimina chat</Button>
              </div>
            </article>
            <article>
              <h3>Icone e avatar</h3>
              <p>Le icone funzionano come calamite: un colore e una forma per riconoscere la chat.</p>
              <div className="ds-specimen ds-icons">
                <div>{seedChats.map(({ topic, id }) => <TopicIcon key={id} topic={topic} />)}</div>
                <div><Avatar person="ada" /><Avatar person="milo" /><Avatar person="nora" /><Avatar person="leo" /></div>
              </div>
            </article>
            <article className="ds-specimen-type">
              <h3>Tipografia</h3>
              <p>Inter Variable: titoli compatti, messaggi ariosi, indicazioni brevi.</p>
              <div className="ds-specimen">
                <div className="ds-type-title">Lista delle attività</div>
                <p>Quali attività restano da fare?</p>
                <small><LockKeyhole aria-hidden="true" /> Privata · Solo tu</small>
              </div>
            </article>
            <article className="ds-specimen-thread">
              <h3>Messaggi e invio</h3>
              <p>Le bolle distinguono chi parla. KinHub mostra l’attesa e poi una risposta completa.</p>
              <div className="ds-specimen">
                <ChatMessage message={{ author: "you", text: "Aggiungi il pane." }} />
                <ChatMessage message={{ author: "assistant", text: "Ho aggiunto «riordinare lo studio» alla lista." }} />
                <div className="ds-composer" inert aria-hidden="true"><div><span>Scrivi a KinHub…</span><SendButton disabled /></div></div>
              </div>
            </article>
          </div>
        </section>
      </div>
    </main>
    <footer className="ds-footer"><div className="ds-wrap"><span className="ds-brand"><KinMark /> KinHub</span><p>Design System · Proposta visiva</p><a href="#inizio">Torna in alto ↑</a></div></footer>
  </>;
}
