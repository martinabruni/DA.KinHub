# Architettura applicativa

## 1. Obiettivo del progetto

Realizzare un'applicazione conversazionale attraverso la quale
un gruppo ristretto di utenti autenticati possa interagire con
le funzionalità e i dati di un servizio applicativo mediante
un agente basato su un modello linguistico.

L'agente utilizza il Model Context Protocol (MCP) per accedere
alle funzionalità esposte dal servizio applicativo.

Il sistema deve garantire che ciascun utente possa accedere
esclusivamente alle funzionalità e alle informazioni per cui
dispone delle necessarie autorizzazioni.

L'applicazione deve essere semplice, leggera, sicura,
manutenibile e facilmente trasferibile tra infrastrutture
differenti.

## 2. Principi architetturali

### 2.1 Local-first

L'infrastruttura deve privilegiare l'esecuzione locale.

Idealmente, tutti i componenti applicativi, i dati e il modello
linguistico devono risiedere su un server casalingo.

L'utilizzo di servizi cloud deve essere possibile, ma non deve
costituire una dipendenza obbligatoria per l'elaborazione
delle richieste tramite LLM.

L'autenticazione tramite Microsoft Entra ID costituisce
una dipendenza esterna esplicita.

### 2.2 Agent-agnostic

L'agente deve essere intercambiabile.

L'interfaccia utente e il server MCP non devono dipendere
da una specifica implementazione dell'agente.

Deve essere possibile utilizzare:

- Un agente eseguito sul server casalingo.
- Un agente eseguito direttamente sul dispositivo utente.
- Un agente eseguito su un server remoto.
- Un agente gestito da un servizio cloud, come Azure AI Foundry.

Non è necessario che il codice dell'agente sia portabile
tra tutti questi ambienti.

È necessario che le differenti implementazioni siano
intercambiabili attraverso contratti applicativi stabili.

### 2.3 Model-agnostic

L'architettura deve consentire la sostituzione del modello
linguistico senza modificare:

- L'interfaccia utente.
- Il server MCP.
- La logica applicativa.
- Il modello di autenticazione e autorizzazione.

Il runtime dell'agente e il runtime di inferenza del modello
devono essere considerati componenti distinti.

### 2.4 Infrastructure-agnostic

L'applicazione deve essere facilmente trasferibile tra:

- Computer personale.
- Server casalingo.
- Raspberry Pi.
- Server remoto.
- Infrastruttura cloud.

Il trasferimento non deve richiedere modifiche al codice
applicativo.

Le differenze infrastrutturali devono essere gestite
attraverso configurazione e deployment.

### 2.5 Security by design

L'autenticazione e l'autorizzazione devono essere applicate
lato server.

Nessun componente client, agente o modello linguistico
deve essere considerato un'autorità attendibile per
determinare i permessi di un utente.

### 2.6 Resource efficiency

L'applicazione deve essere progettata per funzionare
su hardware con risorse limitate.

Devono essere minimizzati:

- Consumo di memoria.
- Consumo computazionale.
- Numero di processi.
- Dipendenze software.
- Servizi infrastrutturali.
- Complessità operativa.

### 2.7 Semplicità

L'architettura deve privilegiare soluzioni pragmatiche,
leggibili e facilmente manutenibili.

Non devono essere introdotte astrazioni, servizi o pattern
architetturali senza benefici concreti.

## 3. Utenti destinatari

L'applicazione è destinata a un gruppo ristretto di utenti.

Ogni utente dispone di una propria identità autenticata.

Gli utenti possono avere ruoli e permessi differenti.

Utenti differenti possono ricevere risposte differenti
alla stessa richiesta, in funzione delle autorizzazioni
e delle risorse alle quali possono accedere.

## 4. Interfaccia utente

### 4.1 Tipologia di applicazione

L'interfaccia utente deve essere una Progressive Web App
(PWA), utilizzabile da browser e installabile sui
dispositivi mobili compatibili.

### 4.2 Interfaccia conversazionale

L'interfaccia deve consentire all'utente di:

- Autenticarsi.
- Inviare messaggi testuali.
- Visualizzare le risposte dell'agente.
- Interagire con il servizio attraverso il linguaggio naturale.

L'interfaccia non deve richiedere all'utente di conoscere
i tool MCP o le modalità tecniche con cui vengono invocati.

### 4.3 Indipendenza dall'agente

L'interfaccia grafica deve rimanere invariata
indipendentemente dall'agente utilizzato.

La comunicazione con l'agente deve avvenire attraverso
un contratto applicativo comune.

Le differenze tra agenti locali, remoti o gestiti devono
essere isolate nelle rispettive implementazioni di
integrazione.

### 4.4 Modalità di risposta

Non è previsto lo streaming delle risposte.

L'utente invia un messaggio e riceve una risposta completa
al termine dell'elaborazione.

Non è imposto un requisito specifico di latenza.

La correttezza delle risposte e l'ottimizzazione delle
risorse hanno priorità rispetto alla velocità.

## 5. Architettura logica

Il sistema è composto dai seguenti componenti logici:

1. Interfaccia utente PWA.
2. Sistema di autenticazione Microsoft Entra ID.
3. Chat API.
4. Agent Adapter.
5. Agent Runtime.
6. Model Provider.
7. MCP Client.
8. MCP Server.
9. Logica applicativa.
10. Sistema di autorizzazione.
11. Database.

### 5.1 Flusso logico principale

    +---------------------------+
    | PWA                       |
    | Interfaccia conversazione |
    +-------------+-------------+
                  |
                  | HTTPS
                  v
    +---------------------------+
    | Chat API                  |
    | Autenticazione            |
    +-------------+-------------+
                  |
                  v
    +---------------------------+
    | Agent Adapter             |
    +-------------+-------------+
                  |
                  v
    +---------------------------+
    | Agent Runtime             |
    | MCP Client                |
    +------+------+-------------+
           |      |
           |      v
           |  +-----------------+
           |  | Model Provider  |
           |  | LLM             |
           |  +-----------------+
           |
           | MCP
           v
    +---------------------------+
    | MCP Server                |
    | Autenticazione            |
    | Autorizzazione            |
    | Logica applicativa        |
    +-------------+-------------+
                  |
                  v
    +---------------------------+
    | Database                  |
    +---------------------------+

## 6. Chat API

La Chat API rappresenta il punto di accesso applicativo
per le implementazioni remote dell'agente.

Le sue responsabilità comprendono:

- Ricezione dei messaggi dell'utente.
- Validazione degli input.
- Validazione dell'identità autenticata.
- Integrazione con l'agente configurato.
- Propagazione sicura dell'identità dell'utente.
- Restituzione della risposta.
- Gestione degli errori.

La Chat API non deve esporre all'interfaccia utente
dettagli specifici dell'implementazione dell'agente.

Il contratto della Chat API deve rimanere stabile
quando viene sostituito l'agente remoto.

## 7. Agente

### 7.1 Responsabilità

L'agente è responsabile di:

- Interpretare il messaggio dell'utente.
- Interagire con il modello linguistico.
- Individuare i tool MCP necessari.
- Generare i parametri delle chiamate.
- Invocare i tool attraverso il client MCP.
- Interpretare i risultati.
- Generare una risposta comprensibile per l'utente.

### 7.2 Separazione delle responsabilità

L'agente non è responsabile di:

- Determinare autonomamente l'identità dell'utente.
- Assegnare ruoli.
- Assegnare permessi.
- Decidere quali dati un utente sia autorizzato a leggere.
- Aggirare i controlli del server MCP.
- Accedere direttamente al database applicativo.

L'accesso alle funzionalità e ai dati applicativi
deve avvenire attraverso il server MCP.

### 7.3 Intercambiabilità

Il sistema deve supportare differenti implementazioni
dell'agente attraverso un contratto comune.

    Agent Contract
        |
        +-- Local Agent
        |
        +-- Self-hosted Agent
        |
        +-- Remote Agent
        |
        +-- Azure Foundry Agent
        |
        +-- On-device Agent

L'introduzione di una nuova implementazione non deve
richiedere modifiche all'interfaccia grafica o al
server MCP.

Un agente eseguito direttamente sul dispositivo può
richiedere un adapter lato client.

Un agente remoto può richiedere un adapter lato server.

### 7.4 Orchestrazione

L'orchestrazione iniziale deve essere minimale.

Non è prevista l'introduzione di framework complessi
per agenti in assenza di requisiti che ne giustifichino
l'utilizzo.

## 8. Modello linguistico

### 8.1 Esecuzione locale

La modalità di esecuzione preferenziale prevede che
il modello linguistico risieda sul server casalingo.

L'inferenza deve poter avvenire senza ricorrere
obbligatoriamente a provider LLM esterni.

### 8.2 Indipendenza dal modello

Il modello linguistico deve essere sostituibile.

L'agente non deve essere vincolato a uno specifico
modello o provider di inferenza.

### 8.3 Requisiti funzionali del modello

Il modello deve essere in grado di:

- Comprendere richieste in linguaggio naturale.
- Comprendere la lingua italiana.
- Selezionare i tool MCP appropriati.
- Generare parametri strutturati.
- Interpretare i risultati dei tool.
- Generare risposte comprensibili.

L'affidabilità del tool calling costituisce un criterio
fondamentale nella selezione del modello.

### 8.4 Sicurezza

Il modello linguistico non deve essere considerato
un componente di sicurezza.

Non deve determinare i permessi degli utenti.

Non deve ricevere credenziali, access token o secret
necessari all'autenticazione delle chiamate.

Le credenziali devono essere gestite dal runtime
applicativo e dal client MCP.

## 9. Model Context Protocol

### 9.1 Ruolo del protocollo

MCP costituisce il protocollo di integrazione tra
gli agenti e il servizio applicativo.

Il server MCP deve essere indipendente:

- Dall'interfaccia utente.
- Dall'implementazione dell'agente.
- Dal modello linguistico.
- Dalla posizione dell'agente.
- Dal provider di inferenza.

### 9.2 MCP Client

Il client MCP è responsabile di:

- Connettersi al server MCP.
- Individuare i tool disponibili.
- Invocare i tool.
- Trasmettere i parametri delle chiamate.
- Allegare le credenziali appropriate.
- Restituire i risultati all'agente.

### 9.3 MCP Server

Il server MCP rappresenta il punto di accesso
alle funzionalità applicative.

Le sue responsabilità comprendono:

- Esposizione dei tool MCP.
- Validazione delle richieste.
- Validazione dell'identità dell'utente.
- Verifica delle autorizzazioni.
- Applicazione delle regole di dominio.
- Accesso controllato ai dati.
- Restituzione dei risultati autorizzati.

Il server MCP deve essere utilizzabile anche da
implementazioni dell'agente differenti da quella
inizialmente sviluppata.

### 9.4 Accesso remoto

Il server MCP deve supportare l'accesso remoto
attraverso un trasporto MCP compatibile con HTTP.

Le comunicazioni remote devono essere protette
mediante HTTPS e autenticazione.

L'esposizione del server MCP non deve comportare
l'esposizione diretta del database.

## 10. Autenticazione

### 10.1 Identity provider

Microsoft Entra ID costituisce il sistema di
autenticazione dell'applicazione.

L'applicazione non deve implementare un proprio
sistema di gestione delle password.

L'autenticazione deve utilizzare protocolli
standard e librerie consolidate.

### 10.2 Identità dell'utente

Ogni richiesta applicativa deve essere associata
all'identità autenticata dell'utente.

L'identità deve derivare da credenziali validate
e non da identificativi dichiarati arbitrariamente
nel payload della richiesta.

Il sistema non deve consentire a un utente di
impersonare un altro utente modificando:

- Il messaggio inviato.
- I parametri dei tool.
- Il payload HTTP.
- Il codice del client.
- Le istruzioni fornite all'agente.

### 10.3 Access token

L'accesso alle API protette deve avvenire mediante
access token emessi da Microsoft Entra ID.

Ogni servizio deve validare i token destinati
alla propria risorsa.

La validazione deve comprendere almeno:

- Firma.
- Issuer.
- Audience.
- Scadenza.
- Validità temporale.
- Scope o permessi richiesti.

L'identità dell'utente deve essere ricavata
dai claim attendibili del token validato.

### 10.4 Agente eseguito sul dispositivo

Quando l'agente viene eseguito direttamente
sul dispositivo dell'utente, il client MCP
deve utilizzare un access token dell'utente
destinato al server MCP.

    Utente
        |
        v
    Microsoft Entra ID
        |
        v
    Client / Agente locale
        |
        | Access token per MCP Server
        v
    MCP Server

Il server MCP identifica direttamente
l'utente attraverso il token ricevuto.

### 10.5 Agente remoto

Quando l'agente viene eseguito su un server
remoto, deve operare per conto dell'utente
autenticato.

Il modello di riferimento prevede l'utilizzo
di identità delegate attraverso OAuth 2.0
On-Behalf-Of di Microsoft Entra ID.

    Utente
        |
        v
    Microsoft Entra ID
        |
        v
    PWA
        |
        | Access token per Chat API
        v
    Chat API
        |
        | On-Behalf-Of
        v
    Agent Runtime / MCP Client
        |
        | Access token per MCP Server
        v
    MCP Server

Il token destinato alla Chat API non deve
essere inoltrato direttamente al server MCP.

Il backend deve ottenere un token appropriato
per la risorsa MCP.

Il server MCP deve poter identificare l'utente
originale per conto del quale viene eseguita
l'operazione.

### 10.6 Identità condivise

Non devono essere utilizzate API key condivise
come sostituto dell'identità dell'utente.

Un'identità applicativa o una Managed Identity
non deve essere utilizzata come unica prova
dell'identità dell'utente nelle operazioni
soggette ad autorizzazioni individuali.

## 11. Autorizzazione

### 11.1 Responsabilità

Il server MCP rappresenta il confine di
autorizzazione delle funzionalità applicative.

Ogni operazione deve essere autorizzata
indipendentemente dall'agente che la invoca.

### 11.2 Role-Based Access Control

Il sistema deve supportare un modello RBAC
(Role-Based Access Control).

I ruoli determinano le operazioni che
un utente è autorizzato a eseguire.

I controlli devono essere effettuati
lato server.

### 11.3 Autorizzazione sulle risorse

Il solo controllo del ruolo non è
necessariamente sufficiente.

Il sistema deve supportare anche controlli
sulle specifiche risorse richieste.

Due utenti con lo stesso ruolo possono
avere accesso a dati differenti.

L'autorizzazione deve quindi considerare:

- Identità autenticata.
- Ruoli.
- Permessi.
- Risorsa richiesta.
- Eventuali vincoli di appartenenza.

### 11.4 Principio del minimo privilegio

Ogni utente deve poter accedere esclusivamente
alle funzionalità e ai dati necessari e
consentiti dalle autorizzazioni assegnate.

Le operazioni non esplicitamente autorizzate
devono essere negate.

### 11.5 Filtraggio dei dati

Il server deve restituire esclusivamente
i dati autorizzati per l'utente.

Non è consentito recuperare dati non
autorizzati e delegarne il filtraggio:

- All'interfaccia utente.
- All'agente.
- Al modello linguistico.

Il controllo deve avvenire prima che i dati
vengano restituiti al chiamante.

### 11.6 Indipendenza dall'agente

L'autorizzazione deve funzionare anche quando:

- L'agente genera una chiamata errata.
- L'agente viene manipolato.
- Il client viene modificato.
- L'utente invoca direttamente il server MCP.
- Viene utilizzato un agente differente.
- Il modello è soggetto a prompt injection.

Nessuna istruzione fornita al modello
linguistico può sostituire i controlli
di autorizzazione lato server.

## 12. Validazione degli input

Ogni input proveniente da componenti esterni
deve essere validato a runtime.

La validazione deve comprendere:

- Body delle richieste HTTP.
- Query parameter.
- Route parameter.
- Parametri dei tool MCP.
- Payload provenienti dagli agenti.
- Dati provenienti da integrazioni esterne.

Devono essere verificati:

- Struttura.
- Tipi.
- Campi obbligatori.
- Vincoli.
- Valori ammessi.

La validazione strutturale deve essere
distinta dalle regole di dominio.

La tipizzazione statica non sostituisce
la validazione runtime.

Le chiamate generate da un modello
linguistico devono essere considerate
input non attendibili.

## 13. Gestione delle eccezioni

Il sistema deve prevedere una gestione
centralizzata degli errori.

Devono essere distinti almeno:

- Errori di validazione.
- Errori di autenticazione.
- Errori di autorizzazione.
- Errori di dominio.
- Errori di infrastruttura.
- Errori del modello linguistico.
- Errori imprevisti.

Le API HTTP devono utilizzare status code
coerenti e risposte di errore standardizzate.

Le risposte di errore MCP devono rispettare
le convenzioni del protocollo.

Non devono essere esposti:

- Stack trace.
- Secret.
- Access token.
- Credenziali.
- Dettagli interni del database.
- Informazioni riservate.

Il sistema deve distinguere i messaggi
destinati all'utente dai dettagli tecnici
destinati al logging.

Le richieste devono essere correlabili
attraverso Request ID o Correlation ID.

## 14. Logging

Il sistema deve utilizzare logging strutturato.

I log devono consentire di diagnosticare:

- Errori applicativi.
- Errori di autenticazione.
- Errori di autorizzazione.
- Errori di comunicazione MCP.
- Errori dell'agente.
- Errori del runtime di inferenza.

I log non devono contenere credenziali,
token o informazioni riservate non necessarie.

La gestione dei log deve essere compatibile
con un ambiente a risorse limitate.

## 15. Infrastruttura

### 15.1 Hardware di riferimento

L'hardware minimo di riferimento è:

- Raspberry Pi 5.
- 4 GB di RAM.
- Architettura ARM64.
- Nessun acceleratore dedicato obbligatorio.

L'applicazione deve essere progettata
considerando questo limite anche quando
viene sviluppata o eseguita su hardware
più potente.

### 15.2 Portabilità hardware

Il sistema deve poter essere distribuito
su infrastrutture ARM64 e AMD64.

L'architettura applicativa non deve
dipendere da una specifica macchina.

### 15.3 Esecuzione continuativa

Il server casalingo deve poter rimanere
acceso ed eseguire continuativamente
l'applicazione.

I componenti devono essere eseguiti
in ambienti isolati e riproducibili.

### 15.4 Separazione tra applicazione e inferenza

Il runtime applicativo e il runtime di
inferenza devono essere separati.

Questa separazione deve consentire di:

- Sostituire il modello linguistico.
- Sostituire il runtime di inferenza.
- Configurare indipendentemente le risorse.
- Utilizzare hardware differenti.
- Spostare l'inferenza su un'altra macchina.
- Utilizzare eventualmente un provider remoto.

### 15.5 Architettura fisica di riferimento

    Host
    |
    +-- Container applicativo
    |   |
    |   +-- PWA
    |   +-- Chat API
    |   +-- Agent Adapter
    |   +-- Agent Runtime
    |   +-- MCP Client
    |   +-- MCP Server
    |   +-- Autenticazione
    |   +-- Autorizzazione
    |   +-- Logica applicativa
    |   +-- Persistenza
    |
    +-- Container di inferenza
    |   |
    |   +-- Runtime LLM
    |   +-- Modello linguistico
    |
    +-- Volumi persistenti
        |
        +-- Dati applicativi
        +-- Modelli linguistici

## 16. Persistenza

I dati applicativi devono risiedere
preferibilmente sul server casalingo.

La persistenza deve essere indipendente
dal ciclo di vita dei container.

La sostituzione o ricreazione di un
container non deve comportare la
perdita dei dati.

I dati devono poter essere trasferiti
tra infrastrutture differenti attraverso
procedure di backup e ripristino.

L'accesso al database deve essere
controllato dalla logica applicativa.

Il database non deve essere direttamente
accessibile agli utenti, agli agenti
o ai modelli linguistici.

## 17. Migrazione dell'infrastruttura

Il sistema deve poter essere trasferito
da una macchina a un'altra senza
modificare il codice applicativo.

La procedura di migrazione deve
comprendere concettualmente:

1. Preparazione del nuovo ambiente.
2. Recupero degli artefatti applicativi.
3. Ripristino della configurazione.
4. Ripristino delle credenziali.
5. Ripristino dei dati persistenti.
6. Ripristino dei modelli necessari.
7. Avvio dei componenti.
8. Aggiornamento dell'instradamento.
9. Verifica del funzionamento.

L'indirizzo utilizzato dai client deve
essere preferibilmente indipendente
dalla macchina fisica che ospita
l'applicazione.

## 18. Configurazione e secret

La configurazione deve essere separata
dal codice sorgente.

Devono essere configurabili almeno:

- Parametri dell'ambiente.
- Configurazione Entra ID.
- Endpoint dei servizi.
- Implementazione dell'agente.
- Provider del modello linguistico.
- Modello linguistico utilizzato.
- Parametri del runtime di inferenza.
- Configurazione della persistenza.

Le credenziali e i secret non devono
essere inclusi nel repository.

I secret applicativi devono rimanere
nei componenti server autorizzati.

Non devono essere distribuite credenziali
server condivise ai dispositivi degli
utenti.

## 19. Stack tecnologico di riferimento

### 19.1 Linguaggio

TypeScript.

Il linguaggio deve essere utilizzato
per frontend e backend, privilegiando
tipizzazione statica, leggibilità
e condivisione dei contratti.

### 19.2 Frontend

- React.
- Vite.
- vite-plugin-pwa.
- Microsoft Authentication Library (MSAL).

### 19.3 Backend

- Node.js LTS.
- Fastify.
- Zod.
- jose.
- Pino.

### 19.4 Persistenza

- SQLite.
- Drizzle ORM.

### 19.5 Model Context Protocol

- SDK ufficiale MCP per TypeScript.

### 19.6 Agente

- Orchestrazione minimale.
- Contratto comune per gli agenti.
- Adapter per implementazioni differenti.
- Separazione tra agente e modello.

### 19.7 Inferenza locale

- llama.cpp.
- Modelli quantizzati compatibili
  con le risorse disponibili.

### 19.8 Testing

- Vitest.

### 19.9 Deployment

- Docker.
- Docker Compose.
- Immagini compatibili ARM64 e AMD64.

### 19.10 Versionamento e automazione

- Git.
- GitHub.
- GitHub Actions.

## 20. Organizzazione architetturale del codice

L'applicazione deve adottare un'architettura
modulare, evitando una distribuzione
prematura in microservizi.

Le responsabilità devono essere separate
logicamente anche quando condividono
lo stesso processo applicativo.

Devono essere mantenuti confini chiari tra:

- Interfaccia utente.
- Contratti applicativi.
- Chat API.
- Autenticazione.
- Autorizzazione.
- Integrazione con gli agenti.
- Integrazione con i modelli.
- Client MCP.
- Server MCP.
- Logica di dominio.
- Persistenza.
- Configurazione.
- Gestione degli errori.

Le astrazioni devono essere introdotte
quando necessarie per garantire
intercambiabilità, isolamento o
testabilità.

Non devono essere introdotti layer
o interfacce privi di benefici concreti.

## 21. Qualità del codice

Il codice deve privilegiare:

- Separation of Concerns.
- Single Responsibility Principle.
- Modularità.
- Leggibilità.
- Tipizzazione statica.
- Testabilità.
- Manutenibilità.
- Dipendenze strettamente necessarie.
- Configurazione centralizzata.
- Gestione sicura dei secret.

Il codice deve essere comprensibile
anche da uno sviluppatore junior.

I pattern architetturali devono essere
introdotti soltanto quando giustificati
dalla complessità effettiva.

## 22. Testing

Il sistema deve essere progettato
per consentire test indipendenti
dei componenti applicativi.

Particolare attenzione deve essere
dedicata a:

- Validazione degli input.
- Validazione degli access token.
- Controlli RBAC.
- Autorizzazione sulle singole risorse.
- Isolamento dei dati tra utenti.
- Invocazione dei tool MCP.
- Gestione delle eccezioni.
- Intercambiabilità degli agenti.
- Intercambiabilità dei modelli.
- Compatibilità ARM64 e AMD64.
- Consumo delle risorse.
- Affidabilità del tool calling.

I test di sicurezza devono verificare
che un utente non possa ottenere
informazioni non autorizzate attraverso
la manipolazione del client, delle
richieste o dell'agente.

## 23. Vincoli architetturali

Il sistema deve rispettare i seguenti
vincoli fondamentali:

- Hardware minimo di riferimento:
  Raspberry Pi 5 con 4 GB di RAM.

- Inferenza locale come modalità
  preferenziale.

- Interfaccia utente installabile
  come PWA.

- Autenticazione tramite
  Microsoft Entra ID.

- Autorizzazione lato server.

- Supporto RBAC.

- Autorizzazione sulle singole risorse.

- Utilizzo di MCP come protocollo
  di accesso alle funzionalità.

- Agenti intercambiabili.

- Modelli linguistici intercambiabili.

- Infrastruttura portabile.

- Persistenza indipendente dai container.

- Nessuno streaming delle risposte.

- Nessun requisito rigido di latenza.

- Nessuna dipendenza obbligatoria
  da provider LLM remoti.

- Nessuna esposizione diretta
  del database.

- Nessuna delega dei controlli di
  sicurezza al modello linguistico.

- Complessità infrastrutturale minima.

## 24. Criteri di successo

L'architettura deve consentire di:

1. Autenticare un utente tramite
   Microsoft Entra ID.

2. Inviare una richiesta attraverso
   l'interfaccia conversazionale.

3. Elaborare la richiesta mediante
   un agente configurabile.

4. Invocare i tool del server MCP
   per conto dell'utente autenticato.

5. Restituire esclusivamente le
   informazioni autorizzate.

6. Generare una risposta completa
   attraverso il modello linguistico.

7. Eseguire il sistema su hardware
   a risorse limitate.

8. Sostituire l'agente senza modificare
   l'interfaccia grafica o il server MCP.

9. Sostituire il modello linguistico
   senza modificare la logica applicativa.

10. Trasferire il sistema su una nuova
    infrastruttura senza modificare
    il codice sorgente.

11. Conservare e ripristinare i dati
    applicativi indipendentemente
    dall'infrastruttura utilizzata.
