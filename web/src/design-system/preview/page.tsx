import { useState } from "react";
import type { ChatTopic } from "../../../../shared/conversations";
import { ThemePicker } from "../../theme";
import { AccountMenu, SettingsForm } from "../../kinhub-overlays";
import {
  AccountButton, AppMark, Bubble, Button, Composer, CountdownToast, Modal, Notice, ScreenHeader, SessionRow, TopicPicker,
} from "../components";
import { colorRoles, themeIds, themes } from "../themes";

const demoAccount = "Marta Bianchi";

function ComponentSamples() {
  const [topic, setTopic] = useState<ChatTopic>("lists");
  const [title, setTitle] = useState("Spesa di casa");
  const [value, setValue] = useState("");
  const [sent, setSent] = useState("");
  const [toast, setToast] = useState(false);
  const [overlay, setOverlay] = useState<"account" | "chat" | "account-settings">();

  return <section className="catalog-section" aria-labelledby="sample-title">
    <h2 className="type-section" id="sample-title">Componenti</h2>
    <div className="catalog-grid">
      <article className="catalog-card">
        <h3 className="type-section">Account e sessioni</h3>
        <div className="catalog-row"><AppMark /><AccountButton name={demoAccount} expanded={overlay === "account"} onClick={() => setOverlay("account")} /></div>
        <ScreenHeader title="Sessioni">
          <Button icon="plus" aria-label="Nuova chat dimostrativa" onClick={() => {
            setTitle("Nuova chat");
            setValue("");
            setSent("");
          }} />
        </ScreenHeader>
        <SessionRow topic={topic} title={title} onClick={() => setOverlay("chat")} />
        <TopicPicker value={topic} onChange={setTopic} />
      </article>
      <article className="catalog-card">
        <h3 className="type-section">Chat e compositore</h3>
        <div className="sample-bubbles">
          <Bubble speaker="user" label="Tu">{sent || "Aggiungi pane e latte alla lista della spesa."}</Bubble>
          <Bubble speaker="assistant" label="KinHub">Fatto. Pane e latte in lista.</Bubble>
        </div>
        <Composer value={value} onChange={setValue} onSend={() => { setSent(value); setValue(""); setToast(true); }}
          onSettings={() => setOverlay("chat")}
          account={<AccountButton name={demoAccount} expanded={overlay === "account"} onClick={() => setOverlay("account")} />} />
      </article>
      <article className="catalog-card">
        <h3 className="type-section">Feedback</h3>
        <Notice tone="success">Impostazioni salvate</Notice>
        <Notice tone="warning">Connessione instabile</Notice>
        <Notice tone="error">Invio non riuscito</Notice>
        <Button variant="outline" onClick={() => setToast(true)}>Mostra conferma</Button>
        {toast && <CountdownToast onDismiss={() => setToast(false)}>Chat creata</CountdownToast>}
      </article>
    </div>
    {overlay === "account" && <AccountMenu name={demoAccount} onDismiss={() => setOverlay(undefined)}
      onSignOut={() => setOverlay(undefined)} onSettings={() => setOverlay("account-settings")} />}
    {overlay === "account-settings" && <Modal title="Impostazioni account" onDismiss={() => setOverlay(undefined)}>
      <ThemePicker />
    </Modal>}
    {overlay === "chat" && <Modal title="Impostazioni" onDismiss={() => setOverlay(undefined)}>
      <SettingsForm value={{ title, topic }} onChange={(value) => { setTitle(value.title); setTopic(value.topic); }}
        onSave={(event) => { event.preventDefault(); setOverlay(undefined); }} />
    </Modal>}
  </section>;
}

export function DesignSystemPreview() {
  return <main className="catalog">
    <header className="catalog-header">
      <div className="catalog-row"><AppMark /><h1 className="type-title">Design System · KinHub</h1></div>
      <ThemePicker />
    </header>
    <section className="catalog-section" aria-labelledby="palette-title">
      <h2 className="type-section" id="palette-title">Colori</h2>
      <div className="catalog-grid">
        {themeIds.map((id) => <article data-theme={id} key={id} className="catalog-card palette">
          <h3 className="type-section">{themes[id].label}</h3>
          <ul>{Object.entries(colorRoles).map(([role, label]) => {
            const color = themes[id].colors[role as keyof typeof colorRoles];
            return <li key={role}>
              <span className="swatch" style={{ backgroundColor: `var(--color-${role})` }} aria-hidden="true" />
              {label}<code>{color}</code>
            </li>;
          })}</ul>
        </article>)}
      </div>
    </section>
    <section className="catalog-section" aria-labelledby="type-title">
      <h2 className="type-section" id="type-title">Tipografia</h2>
      <div className="catalog-card typography-samples">{[
        ["title", "Titolo", "Il tuo spazio di lavoro"],
        ["section", "Sezione", "Conversazioni recenti"],
        ["body", "Corpo", "Riprendi da dove eri rimasto."],
        ["caption", "Didascalia", "Aggiornata poco fa"],
      ].map(([style, label, sample]) => <div key={style}>
        <p className="type-caption muted">{label}</p><p className={`type-${style}`}>{sample}</p>
      </div>)}</div>
    </section>
    <ComponentSamples />
  </main>;
}
