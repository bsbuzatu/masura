# Măsura — metronom și song chart de scenă

Aplicație web instalabilă (PWA), funcționează complet offline după prima deschidere.

- Concerte (setlisturi) → piese (BPM, măsură, gamă) → secțiuni în măsuri (fixe sau deschise)
- Count-in per piesă: pregătire + bețe
- Metronom liber: tempo, măsură, subdiviziuni, tap tempo (nu se transmite către monitoare)
- Click cu volum separat pentru timpul 1, timpii 2–4 și optimi
- Datele stau local pe dispozitiv; export/import JSON pentru backup și transfer

Găzduire: orice server static (ex. GitHub Pages). La fiecare actualizare, crește `VERSION` în `sw.js`.

## Audio pe scenă (v1.14)

Contextul audio se creează cu `latencyHint: 'playback'` și `sampleRate: 48000` (rata plăcii M-Track Duo), cu revenire automată la `playback` fără rată și apoi la valorile implicite dacă browserul refuză. Bufferul mai mare previne clickul granulat/pârâit care apărea după zeci de minute când iPhone-ul se încălzea și iOS încetinea procesorul; rata fixă evită conversia în timp real. Sincronizarea vizuală rămâne compensată cu `outputLatency`/`baseLatency` (`audibleNow()`), inclusiv pentru monitoarele colegilor. Diagnostic: în Setări, ține apăsat pe „Măsura v…” → rata și latențele negociate de iOS.

## Click mai tare și pornire sigură (v1.15)

- **Sunet click „Scenă” (implicit)**: același vârf (−0,2 dBFS) ca vechiul click, dar sună ~70 ms în loc de ~30 ms și e saturat ușor (tanh), deci se aude cu ~9 dB mai tare peste trupă. Vechiul sunet rămâne ca „Clasic (fin)” în Setări → Click.
- **START în metronom pornește la atingere** (ca TAP): timpul 1 cade pe momentul atingerii, nu la ridicarea degetului.
- **Fără primul click înăbușit**: ieșirea audio e ținută trează cât timp aplicația e deschisă, iar clickurile din primele 0,35 s după pornirea sunetului nu se cântă (grila de timp rămâne aceeași).
- **Sunet după ecran stins**: dacă aplicația a stat ascunsă peste 1,5 s sau iOS a întrerupt sunetul, contextul audio se reface la următoarea atingere (niciodată în timpul unei piese).
