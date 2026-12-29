# Esecuzione container locale

Il Compose minimale crea un solo container KinHub: PWA, Chat API e MCP rimangono nel processo applicativo esistente. MCP continua ad ascoltare esclusivamente su loopback nel container e su una porta interna effimera. Ollama resta un processo sull'host, non viene creato né pubblicato da Compose.

## Avvio con Microsoft Entra External ID

Requisiti: Docker Engine/Compose, una configurazione Entra valida nel file `.env` locale e Ollama già in esecuzione sull'host. La configurazione modello predefinita usa `qwen3:1.7b` e l'API OpenAI-compatible di Ollama. `AUTH_STRATEGY` è sempre `entra`; Compose richiede le tre app registration e il secret Chat API server-side:

```powershell
docker compose up --build -d
docker compose ps
```

La PWA/API è pubblicata soltanto su `127.0.0.1:8443`. Compose configura il bind interno a `0.0.0.0` esplicitamente per rendere raggiungibile il processo dal port mapping; questa eccezione è opt-in e destinata al container. Senza `KINHUB_CONTAINER_BIND=true`, un bind wildcard è rifiutato. Un bind host/LAN privato continua a richiedere certificato e chiave TLS.

Su Docker Desktop, `host.docker.internal` permette al container di raggiungere Ollama sull'host senza cambiare il bind di Ollama e senza pubblicarne la porta tramite Compose. `MODEL_BASE_URL` e `MODEL_NAME` sono configurabili, per esempio:

```powershell
$env:MODEL_BASE_URL = "http://host.docker.internal:11434/v1"
$env:MODEL_NAME = "qwen3:1.7b"
docker compose up --build -d
```

Le tre app registration restano distinte: PWA (public client/SPA), Chat API (confidential client) e MCP (resource API). La PWA usa authorization code + PKCE, con redirect già registrati `http://localhost:8443/` e `http://localhost:8443/redirect.html` (o gli equivalenti HTTPS già presenti). Il secret Chat API è solo runtime server-side: non copiarlo nel Dockerfile, build args, immagine o client PWA.

Creare `.env` fuori dal repository e valorizzare `ENTRA_TENANT_ID`, `ENTRA_AUTHORITY`, `ENTRA_OPENID_METADATA_URL`, i tre client ID e `ENTRA_CHAT_CLIENT_SECRET`. Usare authority CIAM tenant-specifica e metadata OpenID HTTPS sullo stesso host; issuer e JWKS sono letti dal metadata e verificati a runtime. Scope predefiniti: `Chat.Access` e `KinHub.Access`. Non mettere il secret nei log, nei comandi condivisi o in output.

```powershell
docker compose up --build -d
```

Non esiste un profilo o un fallback di login locale. Le verifiche automatiche usano metadata/token fixture e non contattano il tenant reale.

## Database persistente

Compose monta il volume nominato `kinhub-data` su `/app/data`; il percorso predefinito resta `/app/data/kinhub-local.sqlite` per non cambiare implicitamente il file usato dal Compose precedente. Prima del cutover, verificare il percorso già usato e impostare `DATABASE_PATH` nel `.env` allo stesso percorso se differisce. La migrazione schema esistente resta attiva e non elimina i record KinHub. I dati creati dal login demo sono associati al tenant/ID locale e non vengono ricollegati automaticamente agli object ID Entra: serve una mappatura/import esplicita prima di renderli visibili agli utenti Entra. Le vecchie tabelle `local_accounts`/`local_sessions`, se presenti, restano inattive e non vengono lette o eliminate dall'app.

Il processo gira come utente Node non-root e la directory del volume è predisposta per quell'UID. Non eseguire `docker compose down -v`: eliminerebbe il volume applicativo. Per backup o trasferimento, fermare l'app e usare un backup SQLite consistente; non copiare il file mentre è in scrittura. La rimozione manuale delle vecchie tabelle di autenticazione può avvenire solo dopo backup e verifica indipendenti.

## Raspberry Pi / Linux

Il Dockerfile usa l'immagine ufficiale Node 24 multiarch e non fissa `platform`, quindi Docker seleziona l'immagine `amd64` o `arm64` dell'host. Compose aggiunge `host.docker.internal:host-gateway`, disponibile nei Docker Engine recenti, per risolvere il gateway host anche su Linux. A differenza di Docker Desktop, Ollama su Linux non è raggiungibile dal container se resta legato solo a `127.0.0.1`: sul Pi bisognerà configurare un bind raggiungibile dalla rete Docker e limitarlo con firewall alla rete/interfaccia necessaria. Non pubblicare la porta Ollama con Compose. Il packaging ARM64 non è stato eseguito su Raspberry Pi; latenza e memoria d'inferenza dipendono dal modello e dalla RAM.

## Verifiche

```powershell
docker compose logs --tail 100 kinhub
docker compose down
```

`docker compose down` rimuove il container ma conserva il volume nominato. La porta e il volume di produzione non vanno riutilizzati per prove distruttive.
