# JSON Editor

Editor JSON evoluto che funziona interamente nel browser. Nessun server, nessun account, nessun dato in uscita.

![JSON Editor](docs/screenshot.png)

## Funzioni

**Cinque viste per ogni pannello**
- **Editor**: evidenziazione della sintassi, validazione in tempo reale, piegatura dei blocchi, ricerca e sostituzione, multi-cursore.
- **Albero**: scorrimento virtuale anche su file da decine di MB, ricerca su chiavi e valori, espandi o comprimi tutto, modifica con doppio clic, eliminazione con il tasto Canc, navigazione da tastiera.
- **Tabella**: mostra gli array di oggetti come tabelle. Puoi ordinare le colonne, filtrarle (testo oppure `> 100`, `<= 5`, `= carta`, `!= null`), nasconderle, riordinarle trascinando l'intestazione e modificare le celle. Gli oggetti annidati si possono appiattire in colonne `a.b.c`.
- **Grafo**: una scheda per ogni oggetto o array, collegate da curve. All'apertura mostra solo la radice. Apri un singolo figlio con la freccia sulla sua riga, oppure tutti i figli di una scheda con la freccia nell'intestazione. Doppio clic su un valore per modificarlo, sulla chiave per rinominarla; clic su una riga e Ctrl+C per copiarne il valore. Pan trascinando, zoom fluido con rotellina o pinch, adatta alla vista, schermo intero, espandi o comprimi tutto, evidenziazione del percorso dalla radice.
- **Timeline**: scegli un campo data dal menu a tendina (es. `mese_pagamento`). Tutti i nodi che lo contengono vengono ordinati dal meno recente al più recente (o al contrario, dal menu Ordine) e raggruppati per anno, mese o giorno, con i periodi vuoti in evidenza. Con il menu **Campi** scegli quali campi mostrare nelle card, con la ricerca quando i campi sono molti. Oltre ai campi del nodo puoi mostrare i valori semplici degli oggetti che lo contengono, raggruppati per distanza: `↑1` è l'oggetto più vicino, `↑2` quello sopra, e così via. Per esempio, per un pagamento dentro un cliente, `↑1 nome` mostra il nome del cliente; il percorso completo compare passando il mouse. I rami fratelli non compaiono. I campi del nodo esclusi diventano un contatore. Riconosce `2024-03`, `03/2024`, `15/03/2024`, `2024-03-15T10:00:00Z`, `202403`, `20240315`, `marzo 2024`, `Q2 2024`, timestamp e nomi dei mesi senza anno.

**Trasformazioni**: formatta, minimizza, espandi JSON annidato nelle stringhe, ordina le chiavi, converti in stringa, rimuovi escape, annulla e ripeti.

**Filtri JSONPath e pulsante Applica**
- Il pulsante Applica invia all'altro pannello il risultato del filtro. Se il filtro è vuoto, copia tutto il documento così com'è. La freccia sul pulsante indica la direzione.
- Il filtro contiene solo quello che scrivi tu. Il percorso del nodo sotto il cursore o selezionato in una vista (es. `$.pagamenti[1].metodo`) compare nella barra di stato in basso: un clic lo copia nel filtro.
- Esempi di filtro: `$.pagamenti[*].importo`, `$.pagamenti[?(@.importo > 100)]`, `$..email`.

**Confronto**: diff dei due pannelli con evidenziazione delle modifiche dentro stringhe e numeri. Entrambi i lati restano modificabili. L'elenco delle differenze strutturali abbina gli elementi degli array per chiave (`id`, `codice`, `nome`...) o per posizione. Un clic porta alla riga.

**Import ed export**
- Apri o trascina: JSON, JSONC, JSON5, JSONL/NDJSON, CSV/TSV, Excel (.xlsx), XML, YAML, Markdown (tabelle), SQL (INSERT).
- Esporta: JSON, JSON minimizzato, JSONL, CSV, Excel, Markdown, SQL INSERT, XML, YAML. Puoi esportare il documento intero, il risultato del filtro o il nodo selezionato.

**Altro**
- Due pannelli affiancati con divisore trascinabile (doppio clic per tornare a 50/50, frecce da tastiera), scambio dei contenuti e modalità collegata (il destro segue il sinistro formattato).
- Numeri grandi senza perdita di precisione: `90071992547409931234` resta tale in tutte le viste e operazioni.
- JSONC opzionale: commenti e virgole finali.
- Link di condivisione con i dati compressi nel frammento `#` dell'indirizzo.
- Tour guidato alla prima apertura (Applica, poi Albero, Tabella, Grafo e Timeline), da rivedere con il pulsante ? in alto.
- Tema chiaro di default, tema scuro o automatico dalle impostazioni. Interfaccia in italiano e inglese, dimensione del testo e rientro configurabili.
- Funziona offline e si può installare come app.

## Telefono

Sotto i 760 px di larghezza l'interfaccia cambia:
- Un pannello alla volta, scelto con il selettore **Sinistro / Destro** in alto. Il pallino pieno indica che il pannello contiene dati.
- **Applica** porta il risultato nell'altro pannello e te lo mostra.
- Le viste (Editor, Albero, Tabella, Grafo, Timeline) sono nella barra in basso; gli strumenti del pannello scorrono in orizzontale.
- Le azioni generali (scambia, collega, confronta, condividi, tema, tour, impostazioni) sono nel menu in alto a destra.
- Nel grafo trascini con un dito e fai zoom con due dita.
- Le finestre si aprono dal basso e i campi di testo non provocano l'ingrandimento automatico di iOS.

## Privacy

Il vincolo "nessun dato in uscita" è imposto dal browser, non solo dal codice:
- La pagina dichiara una Content-Security-Policy con `connect-src 'none'`: il browser blocca qualsiasi `fetch`, XHR o WebSocket, anche se una libreria provasse a farli.
- Tutte le librerie e i font sono nel repository. Non ci sono CDN, analytics o script di terze parti.
- La validazione JSON non scarica schemi remoti.
- Il link di condivisione mette i dati dopo `#`: i browser non inviano mai questa parte al server. Chi riceve il link però può leggerli, e il link resta nella cronologia del browser.
- Nel `localStorage` restano solo le impostazioni (tema, lingua, dimensione del testo) e il segno che il tour è stato visto. Il contenuto dei pannelli non viene salvato.

## Scorciatoie

| Azione | Tasti |
|---|---|
| Formatta | Shift+Alt+F |
| Minimizza | Ctrl+Shift+M |
| Applica filtro | Ctrl+Invio |
| Apri file | Ctrl+O |
| Esporta | Ctrl+S |
| Confronta | Ctrl+Shift+D |
| Cambia vista | Alt+1 ... Alt+5 |
| Cambia pannello | Alt+Freccia sinistra / destra |
| Cerca, sostituisci | Ctrl+F, Ctrl+H |
| Tutti i comandi dell'editor | F1 |

Su macOS usa Cmd al posto di Ctrl.

## Pubblicazione su GitHub Pages

Il progetto è statico e non richiede build.
1. Vai su Settings, Pages del repository.
2. In "Build and deployment" scegli "Deploy from a branch".
3. Seleziona il branch `main` e la cartella `/ (root)`, poi salva.

Dopo circa un minuto l'editor è online su `https://<utente>.github.io/json-editor/`.

Per provarlo in locale serve un server statico qualsiasi, per esempio:

```bash
python3 -m http.server 8000
```

Poi apri `http://localhost:8000`.

## Struttura

```
index.html            pagina e Content-Security-Policy
css/app.css           stile, temi chiaro e scuro
js/main.js            avvio, impostazioni, scorciatoie, esportazione, condivisione
js/pane.js            pannello: editor, viste, barra percorso, stato
js/jsonparse.js       parser JSON/JSONC senza perdita di precisione
js/tree.js            vista Albero
js/table.js           vista Tabella
js/graph.js           vista Grafo
js/timeline.js        vista Timeline
js/dates.js           riconoscimento delle date
js/diff.js            confronto
js/tour.js            tour guidato della prima apertura
js/convert.js         import ed export dei formati
js/xlsx.js            lettura e scrittura Excel senza librerie esterne
sw.js                 uso offline
vendor/               librerie incluse
```

## Librerie incluse

| Libreria | Versione | Licenza | Uso |
|---|---|---|---|
| Monaco Editor | 0.52.2 | MIT | editor e diff |
| jsonpath-plus | 10.3.0 | MIT | query JSONPath |
| js-yaml | 4.1.1 | MIT | YAML |
| JSON5 | 2.2.3 | MIT | file JSON5 |

Le versioni sono fissate nel repository: non ci sono dipendenze da aggiornare né passaggi di build. Le licenze originali sono nelle rispettive cartelle di `vendor/`.

## Licenza

MIT, vedi [LICENSE](LICENSE).
