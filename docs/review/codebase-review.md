# Codebase Review

Data: 2026-06-05

Questo documento raccoglie i problemi trovati durante la review della codebase. Le voci vengono aggiunte progressivamente durante l'analisi.

## Findings

### F-001 - [FIXED] `EditorView.vue` concentra troppe responsabilita

- Severita: alta
- File: `src/views/EditorView.vue`
- Evidenza: il file ha 6562 righe; solo lo script arriva da riga 1 a riga 5582. Dentro lo stesso componente vivono routing, gestione progetto, media import, playback, export, trascrizione, AI editing, AI clipping, vault API key, session storage, layout workspace e conversione view-model.
- Impatto: ogni nuova feature deve attraversare lo stesso componente, aumentando accoppiamento, regressioni e duplicazioni. Il componente e' difficile da testare perche' molte funzioni dipendono da stato locale `ref`, router, IndexedDB/sessionStorage, worker e oggetti URL.
- Raccomandazione: estrarre composable/moduli per aree funzionali (`useProjectLifecycle`, `useTimelinePlayback`, `useTranscriptionFlow`, `useAiEditingFlow`, `useAiClippingFlow`, `useExportFlow`, `useApiKeyVault`). Le funzioni pure gia' presenti nella view, come normalizzazione range e mapping view-model, dovrebbero uscire in moduli testabili.

### F-002 - [FIXED] La codebase non espone una suite di test applicativi

- Severita: alta
- File: `package.json`, `src/`
- Evidenza: `package.json` contiene solo `dev`, `build`, `preview`, `typecheck`; la ricerca di file `*.test.*`/`*.spec.*` non trova test applicativi, solo file sotto `.playwright-mcp` e `node_modules`.
- Impatto: moduli ad alto rischio come `src/engine/operations.ts`, `src/transcription/providers.ts`, `src/ai-clipping/chunking.ts`, `src/security/key-vault.ts` e la view principale possono regredire senza segnale automatico. Il typecheck non copre invarianti di timeline, persistenza, chunking AI, export o normalizzazione transcript.
- Raccomandazione: introdurre almeno test unitari per engine/operations, normalizzazione transcript, chunking/preflight AI, key vault e project-store; aggiungere smoke test UI per import, salvataggio, trascrizione mockata ed export.

### F-003 - [FIXED] AI editing e AI clipping duplicano lo stesso workflow invece di condividere una pipeline

- Severita: media-alta
- File: `src/ai-editing/chat-completions-provider.ts`, `src/ai-clipping/chat-completions-provider.ts`, `src/ai-editing/chunking.ts`, `src/ai-clipping/chunking.ts`, `src/ai-editing/types.ts`, `src/ai-clipping/types.ts`
- Evidenza: entrambi i provider ripetono validazione input, chiamata provider, gestione errori, parsing testo, modalita' single-shot/chunked e aggregazione raw completions. `src/ai-editing/chunking.ts` importa direttamente primitive da `../ai-clipping/chunking`, mentre `types.ts` aliasa `AiEditTranscriptChunkPlan` a `AiClipTranscriptChunkPlan`: il coupling e' gia' reale ma non e' modellato come astrazione condivisa.
- Impatto: ogni modifica a budget, chunking, error handling, preflight, provider API o raw response va replicata e rischia divergenze. Il modulo `ai-clipping/chunking.ts` e' diventato il contenitore implicito di logica generica, ma il nome lo rende semanticamente sbagliato per `ai-editing`.
- Raccomandazione: estrarre un package interno `src/ai/transcript-planning` o simile con pipeline generica: validazione settings, preflight transcript, pianificazione chunk, invocazione provider, parsing JSON, normalizzazione errori e aggregazione raw texts. Editing e clipping dovrebbero fornire schema/prompt/normalizzatore specifici, non ricopiare il flusso.

### F-004 - [FIXED] Le API key LLM vengono salvate in chiaro in `sessionStorage` nonostante il vault

- Severita: alta
- File: `src/views/EditorView.vue`, `src/security/key-vault.ts`
- Evidenza: `readAiLlmSessionSettings()` legge `apiKeys` da `window.sessionStorage` e il watcher LLM riscrive `apiKeys: aiEditApiKeys.value` nello stesso storage. In parallelo esiste un vault cifrato in `src/security/key-vault.ts` basato su PBKDF2/AES-GCM.
- Impatto: l'utente vede un "API key vault" e puo' aspettarsi che le chiavi siano cifrate, ma le chiavi LLM restano recuperabili in chiaro dalla sessione del tab. Il modello di sicurezza e' incoerente e difficile da spiegare o auditare.
- Raccomandazione: non serializzare mai `apiKeys` in `AiLlmSessionSettings`; persistere solo provider/baseUrl/model/prompt e caricare le chiavi dal vault esplicitamente. Se serve una memoria temporanea, tenerla solo in `ref` runtime e cancellarla su lock/logout/route reset.

### F-005 - [FIXED] La cancellazione dell'export worker puo' risolversi comunque con successo

- Severita: alta
- File: `src/export/export-worker-client.ts`, `src/export/export-worker.ts`
- Evidenza: `onAbort()` in `export-worker-client.ts` invia un messaggio `cancel` e imposta un timeout di reject a 1000 ms, ma non marca subito la promise come settled. Se il worker manda `result` prima del timeout, il ramo `message.type === 'result'` chiama `resolve(...)`. Il worker abortisce tramite `controllers.get(id)?.abort()`, ma il messaggio `cancel` puo' arrivare mentre l'export e' gia' in finalizzazione o conversione `blob.arrayBuffer()`.
- Impatto: l'utente puo' premere Cancel e ottenere comunque un file esportato, con stato UI incoerente. Questo e' particolarmente probabile vicino alla fine dell'export.
- Raccomandazione: dopo abort, lo stato del client deve diventare cancellato in modo definitivo: impostare un flag `cancelled`, ignorare `progress/result` successivi e rigettare con `AbortError` subito o al primo ack del worker. Il worker puo' continuare a fare cleanup, ma non deve piu' poter risolvere la promise principale.

### F-006 - [FIXED] Il renderer timeline vive dentro un exporter specifico

- Severita: media
- File: `src/export/timeline-canvas-renderer.ts`, `src/export/media-recorder-webm-draft-exporter.ts`, `src/export/webcodecs-mp4-exporter.ts`, `src/export/webcodecs-webm-exporter.ts`
- Evidenza: `timeline-canvas-renderer.ts` non contiene implementazione; riesporta `TimelineCanvasRenderer` da `media-recorder-webm-draft-exporter.ts`. Gli exporter WebCodecs importano `TimelineCanvasRenderer` dal facade, ma la classe reale resta nello stesso file del MediaRecorder exporter insieme a registrazione, audio mix, MIME selection e utility DOM.
- Impatto: un exporter diventa proprietario implicito del renderer condiviso. Ogni modifica al MediaRecorder exporter puo' toccare accidentalmente il rendering usato anche da MP4/WebM WebCodecs; inoltre il file cresce con responsabilita' non correlate.
- Raccomandazione: spostare `TimelineCanvasRenderer`, `loadRenderableSources`, `drawTimelineFrame` e cleanup sorgenti in `src/export/timeline-canvas-renderer.ts`; lasciare nel MediaRecorder exporter solo cattura stream, pacing, recorder e audio mix.

### F-007 - [FIXED] Le impostazioni LLM sono modellate come `aiEdit*` anche quando non sono editing

- Severita: media
- File: `src/components/AiLlmSettingsFields.vue`, `src/components/ClipsPanel.vue`, `src/components/FastAiClipMakerPanel.vue`, `src/components/FastAiEditorPanel.vue`, `src/components/TranscriptPanel.vue`, `src/views/EditorView.vue`
- Evidenza: `AiLlmSettingsFields` espone props/eventi come `aiEditProviderId`, `aiEditBaseUrl`, `aiEditModel`, `aiEditApiKey`; gli stessi nomi vengono propagati in `ClipsPanel` e `FastAiClipMakerPanel`, che non sono workflow di editing ma di clipping/generazione clip.
- Impatto: il dominio UI perde precisione: una modifica alle impostazioni LLM globali sembra una modifica all'AI editing. Questo aumenta attrito, duplicazione di props/eventi e rischio di wiring sbagliato nei pannelli guidati.
- Raccomandazione: rinominare il contratto condiviso in termini neutrali (`llmProviderId`, `llmBaseUrl`, `llmModel`, `llmApiKey`) e raggruppare props/eventi in un oggetto settings o composable. I pannelli dovrebbero ricevere un `llmSettings` condiviso, non otto props e otto eventi ripetuti.

### F-008 - [FIXED] I metadati persistiti del progetto non hanno un'unica ownership

- Severita: media-alta
- File: `src/fast-modes/index.ts`, `src/views/EditorView.vue`, `src/storage/project-store.ts`, `src/workspace/layout.ts`, `src/engine/project-factory.ts`
- Evidenza: i fast mode hanno normalizzatori e writer dedicati in `src/fast-modes/index.ts`; le AI edit/clip proposals hanno schema, type guard e writer direttamente in `EditorView.vue`; `workspaceType`/`workspacePreset` vengono interpretati separatamente in `project-store.ts`, `workspace/layout.ts`, `engine/project-factory.ts` e `EditorView.vue`.
- Impatto: il formato persistito cresce come un dizionario `Record<string, unknown>` condiviso informalmente. Aggiungere, migrare o rimuovere un campo richiede ricordarsi tutti i lettori sparsi. Questo e' fragile per progetti salvati in IndexedDB, dove i vecchi record restano in giro a lungo.
- Raccomandazione: introdurre un modulo `src/project-metadata` con schema versionato, reader/writer e migrazioni per workspace, AI proposals e fast mode. `EditorView.vue` dovrebbe chiamare funzioni di dominio, non manipolare chiavi metadata raw.

### F-009 - [FIXED] Toolchain package manager ambigua

- Severita: media
- File: `package.json`, `package-lock.json`, `bun.lock`, `.gitignore`
- Evidenza: `package.json` espone script npm e `package-lock.json` e' l'unico lockfile tracciato. Nel worktree esiste anche `bun.lock` non tracciato; il suo workspace non include `js-tiktoken`, che invece e' in `package.json` e `package-lock.json`.
- Impatto: chi usa Bun puo' installare una dipendenza set diversa da quella npm, mentre chi usa git vede costantemente un file non tracciato. Questo e' rumore operativo e puo' produrre bug "funziona sulla mia macchina".
- Raccomandazione: scegliere un solo package manager. Se npm e' quello ufficiale, rimuovere/ignorare `bun.lock` e documentare `npm ci`; se Bun e' supportato, tracciare `bun.lock`, aggiornare gli script e tenere i lockfile sincronizzati intenzionalmente.

### F-010 - [FIXED] Il bundle principale e' troppo grande e il router carica l'editor in modo eager

- Severita: media-alta
- File: `src/router.ts`, `src/views/EditorView.vue`, `vite.config.ts`
- Evidenza: `src/router.ts` importa `EditorView` e `ProjectsView` staticamente. `npm run build` passa, ma Vite segnala `dist/assets/index-*.js` da 6,693.13 kB minificati e 2,863.13 kB gzip.
- Impatto: la pagina progetti paga il costo iniziale dell'editor completo, inclusi moduli AI, trascrizione, export, worker client e librerie pesanti. Il problema deriva anche da F-001: una view monolitica rende difficile separare startup path e feature path.
- Raccomandazione: usare route-level lazy loading (`component: () => import('./views/EditorView.vue')`) e poi spezzare ulteriormente i pannelli/feature pesanti con dynamic import. Aggiungere una soglia `chunkSizeWarningLimit` solo dopo aver ridotto il bundle, non per silenziare il warning.

### F-011 - [FIXED] Le modifiche metadata bypassano dirty tracking e versionamento del progetto

- Severita: media-alta
- File: `src/views/EditorView.vue`, `src/engine/editor-engine.ts`, `src/engine/operations.ts`, `src/fast-modes/index.ts`
- Evidenza: le operazioni normali passano da `touchProject()` e incrementano `project.version`; l'editor marca dirty solo alcune `EditorOperationName` in `DIRTY_PROJECT_OPERATIONS`. Invece AI proposals e fast mode modificano `project.metadata` con `engine.replaceProject(...)`, che emette `project:loaded`, non e' nella dirty set e non incrementa `version`.
- Impatto: se `persistCurrentProjectToBrowser()` fallisce dopo una modifica metadata, lo stato in memoria e' cambiato ma `hasUnsavedChanges` puo' restare falso. Inoltre il campo `version` non riflette cambiamenti persistenti importanti come proposal AI, run fast mode e review state dei candidati.
- Raccomandazione: creare operazioni engine dedicate per patch metadata (`project:metadata:update`) che passino da `touchProject()`, incrementino `version` e siano dirty. Il salvataggio immediato puo' restare, ma il fallback in caso di errore deve lasciare il progetto marcato unsaved.

### F-012 - [FIXED] Mancano linting, formatting e guardrail statici oltre al typecheck

- Severita: media
- File: `package.json`, configurazione repo
- Evidenza: gli script disponibili sono `dev`, `build`, `preview`, `typecheck`; non ci sono config ESLint/Biome/Prettier ne' script `lint`/`format`/`test`.
- Impatto: TypeScript intercetta tipi ma non governa complessita' ciclomativa, import non desiderati, dimensioni file, convenzioni Vue, duplicazioni banali, dipendenze incrociate o stile. In una codebase con file da 6500 righe questo lascia troppo alla disciplina manuale.
- Raccomandazione: introdurre Biome o ESLint + Prettier, con regole minime su import ordering, no-explicit-any, max-lines mirato, unused exports, Vue recommended e script CI `npm run lint && npm run typecheck && npm test`.

### F-013 - [FIXED] Wrapper IndexedDB duplicati in piu' store

- Severita: media
- File: `src/storage/project-store.ts`, `src/storage/api-key-vault-store.ts`, `src/transcription/transcript-cache-store.ts`
- Evidenza: i tre moduli definiscono ciascuno helper locali per `open`, `put`, `get/getAll`, `delete`, `clear` e `transactionDone`, con messaggi e comportamenti leggermente diversi.
- Impatto: ogni bug di gestione transazioni, chiusura DB, error wrapping o upgrade deve essere corretto in tre posti. L'app sta gia' persistendo progetti, blob media, vault cifrato e transcript cache: la persistenza e' abbastanza centrale da meritare un layer condiviso.
- Raccomandazione: estrarre `src/storage/indexed-db.ts` con primitive tipizzate (`openDatabase`, `requestToPromise`, `transactionDone`, `getAll`, `put`, `deleteRecord`, `clearStore`) e lasciare nei singoli store solo schema, upgrade e mapping dominio.

### F-014 - [FIXED] Tipi e handler delle impostazioni export sono duplicati tra view e pannelli

- Severita: media
- File: `src/views/EditorView.vue`, `src/components/ExportDialog.vue`, `src/components/ClipsPanel.vue`, `src/components/FastAiClipMakerPanel.vue`
- Evidenza: `ExportFormat`, `ExportSizePreset`, `ExportQuality`, `ExportSettings` e le relative option interface sono ridefinite in piu' file. Anche gli handler `updateFormat`, `updateSizePreset`, `updateQuality`, `updateFps`, `updateBitrate` sono sostanzialmente duplicati nei pannelli.
- Impatto: aggiungere un formato o preset richiede modifiche coordinate in piu' componenti, con cast manuali da `HTMLSelectElement.value` e rischio di divergenze. La logica di normalizzazione bitrate/qualita' e' gia' duplicata tra `updateExportSettings` e `updateAiClipExportSettings`.
- Raccomandazione: creare `src/export/settings.ts` con tipi, option list, default, normalizzatore e reducer `updateExportSettings(previous, patch)`. I componenti dovrebbero emettere patch tipizzate, non ricostruire tutto l'oggetto.

## Verification

- `npm run typecheck`: passato.
- `npm run build`: passato; Vite segnala il chunk principale oltre 500 kB (`index-*.js` 6,693.13 kB minificati, 2,863.13 kB gzip), registrato in F-010.
