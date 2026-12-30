import { useState } from "react";
import { Button, Modal, Notice, ScreenHeader } from "./design-system/components";
import { SessionExpired } from "./auth";

type Account = { headers(): Promise<Record<string, string>> };

export function ProfileDeletePage({ account, onExpired, onBack }: { account: Account; onExpired(): void; onBack(): void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function removeProfile() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/profile", {
        method: "DELETE",
        headers: { ...await account.headers(), "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true }),
        cache: "no-store",
        redirect: "error",
      });
      if (response.status === 401) throw new SessionExpired();
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(typeof body?.error?.message === "string" ? body.error.message : "Non è stato possibile eliminare il profilo.");
      }
      onExpired();
    } catch (reason) {
      if (reason instanceof SessionExpired) onExpired();
      else setError(reason instanceof Error ? reason.message : "Non è stato possibile eliminare il profilo.");
    } finally { setBusy(false); }
  }

  return <section className="screen settings-screen">
    <ScreenHeader title="Elimina profilo">
      <Button variant="ghost" icon="back" aria-label="Torna alle impostazioni" onClick={onBack} />
    </ScreenHeader>
    <div className="settings-content profile-delete-content">
      <p>Questa azione elimina il tuo profilo e i dati associati. Non può essere annullata.</p>
      {error && <Notice tone="error">{error}</Notice>}
      <Button variant="danger" onClick={() => { setError(""); setConfirming(true); }}>Elimina profilo</Button>
    </div>
    {confirming && <Modal title="Conferma eliminazione profilo" busy={busy} onDismiss={() => setConfirming(false)}>
      <p>L’eliminazione è definitiva. Confermi di voler eliminare il profilo?</p>
      <p>Se sei l’unico membro, verrà chiusa anche la famiglia. Se ci sono altri membri e sei l’unico proprietario, prima promuovi un altro membro a proprietario.</p>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="form-actions">
        <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>Annulla</Button>
        <Button variant="danger" disabled={busy} onClick={() => void removeProfile()}>{busy ? "Eliminazione…" : "Conferma eliminazione"}</Button>
      </div>
    </Modal>}
  </section>;
}
