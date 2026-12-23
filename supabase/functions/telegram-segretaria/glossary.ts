// Dizionario del materiale elettrico: dalle sigle scritte sulle bolle ricava le parole che usa un elettricista.
// Nessuna IA: il programma applica queste regole a ogni riga di bolla, fattura, scontrino e rapportino.
const norm = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// [sigla o parola scritta sulla bolla, parole con cui la chiama chi lavora]
const RULES: [RegExp, string][] = [
  // ---- cavi
  [/\b(fs17|fs18|n07v-?k|h07v-?k|n07vk|h07vk)/, "cordina cavo unipolare filo flessibile"],
  [/\b(n07v-?u|h07v-?u|n07vu|h07vu)/, "cordina cavo unipolare filo rigido"],
  [/\b(fg16o?r16|fg16o?m16|fg16|fg17|fg7o?r|fg7|arg16|rg16|rg7|n1vv|arg7)/, "cavo multipolare gomma"],
  [/\b(fror|froh2r|fro?r|h05vv|h07vv|h05rn|h07rn|h05rr|neoprene|gommato)/, "cavo multipolare flessibile gomma"],
  [/\b(h07rn|h05rn|h07rnf|h05rnf)/, "cavo cantiere prolunga neoprene"],
  [/\b(ftg10|ftg18|firewall|resistente al fuoco|antifiamma)/, "cavo antincendio resistente fuoco"],
  [/\b(h1z2z2|fotovolt|solare|pv1)/, "cavo solare fotovoltaico"],
  [/\b(cat ?[5-8]e?|utp|ftp|sftp|s\/ftp|u\/utp|lan|ethernet)/, "cavo rete lan dati ethernet"],
  [/\b(rg ?6|rg ?59|rg ?11|coax|coassial|antenna|sat\b)/, "cavo antenna coassiale tv satellite"],
  [/\b(citofon|videocitofon|2 ?fili|bus\b|knx|domotic)/, "cavo citofono bus domotica"],
  [/\b(telefon|doppino|tel\.?\b)/, "cavo telefono doppino"],
  [/\b(piattina|h03vvh2|treccia|trecciola|cordoncino|bipolare tondo)/, "cavo piattina bipolare"],
  [/\b(bobina|matassa|rotolo|couronne|rot\.?\b|mat\.?\b)/, "rotolo matassa bobina"],
  [/\b(cavo|cav\.?)\b/, "cavo"],
  [/\b(?:\d\s*[xg]\s*\d|1\s*x)/, "cavo"],
  // ---- tubi, canaline, guaine
  [/\b(corrug|cor\.?\b|flessibile pieghevole|pieghev|tubo flex|guaina corrug)/, "tubo corrugato guaina pieghevole"],
  [/\b(tubo rigido|rigido|trp|pesante|pvc rigido|tubo pvc|tubo pesante)/, "tubo rigido pvc"],
  [/\b(guaina|spiralat|spirale|guaina flex|metall)/, "guaina spiralata flessibile"],
  [/\b(canalin|canaletta|canale|battiscopa|canal|minicanal)/, "canalina canaletta battiscopa"],
  [/\b(tubo|tubi|tub\.?\b)/, "tubo"],
  [/\b(sonda|tirafilo|passafilo)/, "sonda tirafilo passafilo"],
  [/\b(raccord|curva|manicott|giunto|gomito|cavallott|passacavo|pressacavo|pressatubo|pg ?\d+)/, "raccordo curva manicotto giunto pressacavo"],
  // ---- scatole, cassette, quadri
  [/\b(scatola|scat\.?\b)/, "scatola"],
  [/\b(deriv|derivaz|cassetta|cass\.?\b)/, "scatola derivazione cassetta"],
  [/\b(502|503|504|503e|incasso|inc\.?\b)/, "scatola incasso frutti moduli 503"],
  [/\b(ip ?(20|40|44|55|65|66|67)|stagn|esterno|opaca|a vista|ip\d\d)/, "stagna esterno vista"],
  [/\b(quadro|quadr|centralin|armadio|armadietto|cassetta quadro)\b/, "quadro centralino armadio moduli"],
  [/\b(din\b|guida din|barra|pettine|ponticell|morsettiera|morsettier)/, "guida din barra pettine morsettiera"],
  // ---- prese, frutti, placche
  [/\b(pres[ae]|schuko|bipasso|universal|10\/?16|2p\+t|2p ?\+ ?t|presa shuko)/, "presa corrente schuko bipasso"],
  [/\b(interr|int\.?\b|deviat|invert|puls|tasto|comando|comandi)/, "interruttore deviatore invertitore pulsante comando"],
  [/\b(deviatore|1 ?via|2 ?vie)/, "deviatore"],
  [/\b(invertitore|inv\.?\b)/, "invertitore"],
  [/\b(pulsante|puls\.?\b|campanello|suoneria)/, "pulsante campanello"],
  [/\b(rj ?45|dati|rj ?11|tv\b|sat\b|presa tv|presa dati|presa lan)/, "presa dati rj45 tv antenna"],
  [/\b(placca|supporto|cornice|telaio|mascherina)/, "placca supporto cornice"],
  // ---- protezioni e quadri elettrici
  [/\b(magnetoterm|magn\.?\b|1p ?\+ ?n|curva c|curva b|\bc ?(6|10|16|20|25|32|40|50|63)\b)/, "magnetotermico automatico interruttore"],
  [/\b(differenz|\bdiff\b|\bidn\b|\bmtd\b|salvavita|tipo a\b|tipo ac\b|tipo b\b|30 ?ma|300 ?ma)/, "differenziale salvavita"],
  [/\b(sezionat|fusibil|portafus|\bnh\b|valvola|valvole)/, "sezionatore fusibile valvola"],
  [/\b(contattor|telerutt|rele\b|relay|temporizz|timer|orologio|crepuscol|interruttore orario|scaricator|\bspd\b|sovratens)/, "contattore teleruttore relè timer crepuscolare scaricatore"],
  [/\b(alimentat|trasformat|trasf\.?\b|driver|convertit|\b12 ?v\b|\b24 ?v\b|\b230 ?v\b)/, "alimentatore trasformatore driver"],
  // ---- luci
  [/\b(led\b|lampad|lamp\.?\b|faretto|faretti|gu10|gu5|e27|e14|b22|g9|g13|plafon|pannello led|striscia|nastro led|applique|proiettor|fari\b|luce|luci|emergenza|lampione|palo\b)/, "lampada luce led illuminazione faretto plafoniera"],
  [/\b(striscia|nastro led|barra led|strip)/, "striscia led nastro"],
  [/\b(emergenza|autonom)/, "luce emergenza"],
  // ---- giunzioni e fissaggi
  [/\b(wago|morsett|connett|faston|capicorda|puntalin|terminal|ferrul|giunzion|mammut|cappucc)/, "morsetto connettore wago capicorda puntalino"],
  [/\b(fascett|collarin|clip\b|staffa|graffett|fissatub|supporto tubo|omega)/, "fascetta graffetta staffa clip"],
  [/\b(vite|viti|tassell|tirant|chiodo|rondell|dado|bullon|fischer|ancorant|zanca)/, "vite tassello viti fissaggio"],
  [/\b(nastro isol|isolant|nastro pvc|termorestr|guaina termo|silicon|schiuma|sigillant|stucco)/, "nastro isolante termorestringente silicone"],
  [/\b(cacciavit|pinza|tronchese|spelafil|trapano|punta|seghetto|flex|metro\b|livella|multimetro|pila|batteria|torcia|lama|disco|\bsega\b)/, "attrezzo utensile"],
  // ---- impianti speciali
  [/\b(citofon|videocitofon|monitor|targa|posto esterno)/, "citofono videocitofono"],
  [/\b(termostat|cronotermost|valvol|testina|elettrovalv|sonda temperat)/, "termostato cronotermostato"],
  [/\b(sensor|rivelator|allarme|sirena|sirene|antifurto|telecamer|ip cam|nvr|dvr|centrale)/, "sensore allarme antifurto telecamera"],
  [/\b(wallbox|colonnin|ricarica|inverter|batteria accumulo|stringa|mc4|pannell|modulo fv)/, "wallbox ricarica auto fotovoltaico inverter"],
  [/\b(messa a terra|picchetto|dispersor|\bterra\b|nodo equipot|\bpe\b)/, "terra picchetto dispersore"],
  [/\b(ventol|aspirator|estrattor|ventilat|cappa|scaldabagno|boiler|caldaia|condizionat|split)/, "ventola aspiratore"],
  [/\b(cancell|automazion|motore|motoriduttor|fotocellul|lampeggiat|telecomand|radiocomand)/, "automazione cancello fotocellula telecomando"],
];

const COLORS: [string[], string][] = [
  [["bl", "blu", "bu", "azzurro", "azzurra"], "blu"],
  [["ne", "nero", "nera", "nere", "neri", "bk"], "nero"],
  [["ma", "mr", "marrone", "br"], "marrone"],
  [["gr", "grigio"], "grigio"],
  [["ro", "rosso", "rossa", "rosse", "rossi", "rd"], "rosso"],
  [["gv", "giallo", "gialla", "gialle", "ge", "yg"], "giallo"],
  [["bi", "bianco", "bianca", "bianche", "bianchi", "ws"], "bianco"],
  [["ar", "arancio", "arancione"], "arancione"],
  [["vi", "viola"], "viola"],
  [["ve", "verde", "verdi", "gn"], "verde"],
  [["ce", "celeste"], "celeste"],
  [["rs", "rosa"], "rosa"],
];

export function hint(desc: unknown): string {
  const t = norm(desc), w = new Set(t.match(/[a-z0-9]+/g) || []), out: string[] = [];
  for (const [re, words] of RULES) if (re.test(t)) out.push(words);
  for (const [keys, name] of COLORS) {
    if (!keys.some((k) => w.has(k))) continue;
    if (name === "marrone" && /\d\s*ma\b/.test(t) && !w.has("marrone") && !w.has("mr")) continue; // "30 mA" non e' un colore
    out.push(name);
  }
  if (w.has("gv") || /\bg\/v\b|giallo\/?verde|giallo verde/.test(t)) out.push("giallo verde");
  const sec = t.match(/(?:\b1\s*x\s*|\b)(\d+(?:[.,]\d+)?)\s*(?:mmq|mm2|mm²|mq)\b/);
  if (sec) out.push(sec[1].replace(",", ".") + " mmq mm sezione");
  const poles = t.match(/\b(\d)\s*[xg]\s*\d/);
  if (poles) { const n = Number(poles[1]); out.push(n === 1 ? "unipolare" : n === 2 ? "bipolare" : n === 3 ? "tripolare" : n === 4 ? "quadripolare" : n === 5 ? "pentapolare" : ""); }
  const dia = t.match(/(?:\b(?:d|diam|diametro|ø|o)\.?\s*(\d{2,3})\b|\b(\d{2,3})\s*mm\b)/);
  if (dia) { const d = dia[1] || dia[2]; if (Number(d) >= 10) out.push(d + " mm diametro"); }
  const amp = t.match(/\b(\d{1,3})\s*a\b/);
  if (amp) out.push(amp[1] + " a ampere");
  const ma = t.match(/\b(\d{2,3})\s*ma\b/);
  if (ma) out.push(ma[1] + " ma milliampere");
  const mt = t.match(/(?<![.,\d])\b(\d{1,3})\s*(?:m|mt|metri|mtl)\b/);
  if (mt) out.push(mt[1] + " metri");
  return [...new Set(out.join(" ").split(/\s+/).filter(Boolean))].join(" ");
}
