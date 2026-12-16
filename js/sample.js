// Documento di esempio mostrato al primo avvio.
export const SAMPLE = `{
  "cliente": {
    "codice": "C-1042",
    "nome": "Studio Rossi",
    "attivo": true,
    "contatti": { "email": "info@example.com", "telefono": null },
    "id_esterno": 90071992547409931234
  },
  "pagamenti": [
    { "id": 1, "mese_pagamento": "2024-01", "importo": 120.5, "metodo": "bonifico", "stato": "pagato" },
    { "id": 2, "mese_pagamento": "2024-02", "importo": 120.5, "metodo": "carta", "stato": "pagato" },
    { "id": 3, "mese_pagamento": "2024-04", "importo": 98, "metodo": "bonifico", "stato": "pagato" },
    { "id": 4, "mese_pagamento": "2024-05", "importo": 135.25, "metodo": "carta", "stato": "in attesa" },
    { "id": 5, "mese_pagamento": "2023-11", "importo": 110, "metodo": "contanti", "stato": "pagato" }
  ],
  "note": "{\\"origine\\":\\"import\\",\\"versione\\":2}"
}`;
