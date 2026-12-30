# KinHub — La chat di casa

KinHub è una PWA conversazionale in italiano. Le conversazioni sono persistenti e condivisibili. KinList gestisce liste personali nominate e attività con stato di completamento; il proprietario può condividerle in sola lettura con singoli membri della propria famiglia.

## Avvio con Microsoft Entra External ID

KinHub usa esclusivamente Microsoft Entra External ID: non esistono account locali, password demo o login di riserva. Installa Node.js 24 LTS, copia [`.env.example`](.env.example) in `.env` e inserisci i valori delle tre app registration Entra documentate più avanti. Non copiare il secret Chat API nel client o nel repository.

```bash
npm ci
npm run build
npm run seed
npm start
```

Apri `http://localhost:8443` e accedi con Microsoft. Il database predefinito è `./data/kinhub-local.sqlite`, mantenuto per compatibilità con il volume Compose esistente. La nuova chat resta una bozza fino al primo invio. Puoi scegliere il tema dalle impostazioni dell’account, accessibili dall’avatar accanto al compositore.

Il flusso delle conversazioni usa le API persistenti `/api/chats` e `/api/chats/:id/messages`; il messaggio viene mostrato come attività in corso e la risposta appare completa al termine. I testi delle API e dell’interfaccia sono nel catalogo condiviso [`shared/i18n/it.ts`](shared/i18n/it.ts).

La PWA acquisisce un access token delegato per la Chat API con MSAL e PKCE. La Chat API verifica issuer, audience, tenant, client autorizzato e scope, poi usa On-Behalf-Of per ottenere un token MCP distinto e limitato alla richiesta.

### API per le conversazioni

I contratti TypeScript sono in [`shared/conversations.ts`](shared/conversations.ts). Le API protette richiedono un bearer token Entra valido per la Chat API.

- `GET /api/me` restituisce `{ user, familyMembers }`. Ogni persona ha `id`, `name` e `shortName`. Il profilo elenca gli altri membri della famiglia quando l’account appartiene a una sola famiglia.
- `GET /api/chats` restituisce `{ chats }` con le chat proprie e quelle che l’utente può leggere. `isOwned` distingue le due categorie; `isShared` indica se ci sono destinatari. `owner` e `sharedWith` contengono i dati per badge e avatar. `GET /api/chats/:id` include anche `messages`.
- `POST /api/chats` crea una chat a partire da un oggetto JSON (`{}` crea una chat privata dal titolo «Nuova chat»). `PATCH /api/chats/:id` accetta `title`, `topic` e `sharedWithIds`. Se presente, `sharedWithIds` sostituisce tutti i destinatari; `[]` revoca l’accesso. Solo il proprietario può modificare, condividere con altri membri della sua famiglia o eliminare (`DELETE /api/chats/:id`).
- `POST /api/chats/:id/messages` accetta `{ message }` dal proprietario, restituisce `{ answer, messages }` al termine dell’elaborazione e salva il turno. Chi riceve la chat può leggere l’intera cronologia.

## KinList via MCP

Il server MCP espone `list_lists`, `create_list`, `rename_list`, `delete_list`, `list_items`, `create_item`, `update_item`, `delete_item`, `list_share_recipients`, `share_list`, `revoke_list_share` e `list_family_members`. Quest’ultimo conserva il contratto `{ names }`; `list_share_recipients` restituisce ID e nomi dei membri autorizzabili per una lista dell’owner.

Le liste nuove sono personali e funzionano anche senza membership familiare. Solo l’owner può rinominare/eliminare la lista, modificare le voci o gestirne la condivisione. Un destinatario autorizzato può leggere la lista, mai modificarla. Una condivisione è possibile solo con un membro della famiglia attuale dell’owner; la perdita della membership revoca il grant e il rientro non lo ripristina. Le liste migrate senza owner individuale restano leggibili ai membri attuali della famiglia d’origine e non sono modificabili da alcun utente.

All’avvio, una migrazione SQLite versionata e transazionale copia i record legacy in una lista familiare di sola lettura, conservando ID, testo e posizione e impostando il completamento a falso. Aggiorna anche il topic chat legacy a `lists` senza alterare conversazioni o turni. La migrazione è ripetibile e non elimina le tabelle legacy.

## Design system

- Apri [Design System](http://localhost:8443/design-system.html) per provare gli stessi [componenti](web/src/design-system/components.tsx) della PWA con dati dimostrativi. Scala tipografica, spazi, raggi, misure e alias semantici sono in [`tokens.css`](web/src/design-system/tokens.css).
- Per aggiungere un tema, inserisci una voce in [`themes.ts`](web/src/design-system/themes.ts) con un ID in kebab-case (`system` è riservato), un’etichetta, lo schema (`light`/`dark`) e i colori richiesti da `ThemeColors`. Puoi anche impostare `fontFamily` e `spacingScale` per cambiare carattere e densità. CSS, selettore e campioni del catalogo derivano dal registro. Controlla il contrasto di testo, primario, bordi e stati sulla nuova superficie; `systemThemes` definisce i temi usati seguendo le preferenze del dispositivo.

## Rete e inferenza

- Per aprire la PWA da altri dispositivi sulla LAN, assegna al server un IPv4 privato e un nome DNS locale. Configura `KINHUB_HOST`, `KINHUB_PORT`, `TLS_CERT_PATH` e `TLS_KEY_PATH` con un certificato attendibile anche sui telefoni. Consenti l’accesso alla porta KinHub dalla sola sottorete domestica; MCP ascolta comunque in loopback. Per un tunnel di prova usa un’istanza con un database separato e solo dati fittizi, in bind su `127.0.0.1`.
- KinHub usa Ollama con modello `qwen3:1.7b`. Node diretto, se non configurato, si collega a `http://127.0.0.1:11434/v1`; Compose usa `http://host.docker.internal:11434/v1`. Verifica che Ollama risponda a `GET http://127.0.0.1:11434/api/tags`. KinHub chiama l'API Chat Completions senza chiave API e con `stream: false`.
- Puoi cambiare indirizzo e modello con `MODEL_BASE_URL` e `MODEL_NAME`; lascia queste variabili commentate in `.env` per usare i default distinti di Node e Compose. Per Raspberry Pi imposta l'IPv4 privato raggiungibile da KinHub, ad esempio `MODEL_BASE_URL=http://192.168.1.20:11434/v1`. Il modello è sempre necessario: KinHub scopre il catalogo MCP completo e può invocare le operazioni KinList.

```bash
llama-server -m /percorso/modello.gguf --alias qwen3:1.7b --jinja --host 127.0.0.1 --port 11434
```

Il modello deve supportare il tool calling. KinHub invia la domanda e le definizioni scoperte tramite MCP come metadati degli strumenti, quindi esegue le chiamate autorizzate e restituisce i risultati al modello come messaggi `role: "tool"` con il rispettivo `tool_call_id`. Se llama.cpp restituisce la chiamata come oggetto JSON in `content`, KinHub la valida e le assegna un ID prima di invocare MCP. Il modello formula la risposta finale. Le credenziali rimangono tra Chat API e MCP.

`CHAT_CONTEXT_TOKENS` (default `1200`) è il budget **netto** per la cronologia della sessione più il nuovo messaggio. KinHub non dispone del tokenizer del runtime: per ogni messaggio stima un token per byte UTF-8 più 16 per ruolo e delimitatori. È una stima prudenziale per Qwen3 e tokenizer con fallback a byte. Se l’invio supera il budget, l’API risponde con `CHAT_CONTEXT_LIMIT` prima di invocare il modello o salvare il turno. La cronologia resta leggibile e l’utente può continuare in una nuova chat.

Dimensiona il budget netto rispetto al contesto **effettivo** allocato dal runtime. Per il catalogo MCP di KinHub e il budget di default, usa almeno 8192 token come punto di partenza: il resto della finestra serve al prompt di sistema, agli schemi MCP, ai risultati degli strumenti e a un massimo di 1024 token di generazione per chiamata. Per una richiesta di sola enumerazione delle liste, quando il modello seleziona `list_lists`, KinHub mostra il risultato MCP senza una seconda inferenza. Altre operazioni con più passaggi o risultati MCP particolarmente grandi possono richiedere più spazio. Per Ollama controlla `context_length` in `GET /api/ps` quando il modello è caricato; usa `OLLAMA_CONTEXT_LENGTH` sul servizio Ollama o `num_ctx` nel Modelfile. L’API compatibile OpenAI non cambia la finestra del modello.

L’istanza KinHub serve un turno alla volta per sessione e restituisce `CHAT_BUSY` agli invii concorrenti. Per riprovare un invio usa lo stesso `requestId`: l’API restituisce il turno già salvato oppure, se uno strumento di scrittura potrebbe essere stato eseguito senza conferma, risponde con `TURN_UNCONFIRMED`.

## Configurazione Microsoft Entra External ID

`AUTH_STRATEGY` può essere omesso o impostato a `entra`; ogni altro valore, incluso `local`, viene rifiutato. La Chat API valida il token della PWA e usa il flusso On-Behalf-Of per ottenere la credenziale MCP.

Registra tre applicazioni **single-tenant** nello stesso tenant. Per entrambe le risorse API, configura `api.requestedAccessTokenVersion` a `2` nel manifesto.

1. **MCP**: esponi `api://<ENTRA_MCP_CLIENT_ID>` e lo scope delegato configurato in `ENTRA_MCP_SCOPE` (ad esempio `KinList.Access`).
2. **Chat API**: esponi `api://<ENTRA_CHAT_CLIENT_ID>` e lo scope delegato `Chat.Access`. Aggiungi lo scope MCP configurato come permesso delegato verso MCP e concedi il consenso amministrativo per il tenant. Genera un client secret per Chat API e usa il suo **valore** come `ENTRA_CHAT_CLIENT_SECRET`, disponibile solo sul server.
3. **PWA**: in **Authentication → Add a platform → Single-page application**, registra l’URI esatto di redirect, ad esempio `https://kinhub.home.arpa:8443/redirect.html`. La pagina di redirect del bridge MSAL deve essere servita senza l’header `Cross-Origin-Opener-Policy`. Registra anche l’origine con slash finale (es. `https://kinhub.home.arpa:8443/`) per il ritorno dopo il logout. Aggiungi `Chat.Access` come permesso delegato verso Chat API e concedi il consenso amministrativo.
4. Copia tenant ID e i tre **Application (client) ID** nel `.env`.

Compila le variabili `ENTRA_*`, poi esegui i comandi di avvio. Per Entra in HTTP sul server di sviluppo, registra `http://localhost:8443/redirect.html` e `http://localhost:8443/` nella PWA Entra.

## Verifica

- Da un altro dispositivo sulla LAN apri l’URL HTTPS di KinHub; su un browser compatibile usa il comando **Installa app** o **Aggiungi alla schermata Home**.
- Accedi con due utenti Entra distinti, crea una chat per ciascuno e verifica che le conversazioni restino isolate per account.
- In modalità `openai`, ferma il server di inferenza e invia una domanda. KinHub deve mostrare un errore recuperabile e mantenere il testo nel compositore; riavvia l’inferenza e invia di nuovo il testo con il pulsante di invio (o `Invio`).
- Esegui `npm test` per verificare autenticazione, autorizzazioni owner/destinatario/membro storico, CRUD e condivisione via MCP, isolamento tra famiglie, migrazione legacy/idempotenza e propagazione sicura degli errori.
