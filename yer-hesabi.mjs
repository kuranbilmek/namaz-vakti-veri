// Yurt dışı şehirlerin koordinatını ve saat dilimini bulur (ağ kullanmaz).
//
// Diyanet API koordinat vermez; şehir ayrıntısında kıble açısı ve Kâbe'ye uzaklık vardır. Bu ikisinden
// koordinat çıkar (iki çözüm olabilir). Doğru çözüm ve saat dilimi, şehrin kendi vakitleriyle seçilir:
// güneşin doğuşu ile batışının ortası boylamı, gündüzün uzunluğu enlemi ele verir.
const R = Math.PI / 180;
const KABE = { enlem: 21.4225, boylam: 39.8262 };
const YER_YARICAPI_KM = 6371;

const sar = (b) => ((((b + 180) % 360) + 360) % 360) - 180;
const ortanca = (d) => {
  const s = [...d].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};

/** Güneşin deklinasyonu (derece) ve zaman denklemi (dk) — NOAA, günlük doğruluk yeterli */
export function gunes(ms) {
  const T = (ms / 86400000 + 2440587.5 - 2451545) / 36525;
  const L = (280.46646 + T * 36000.76983) * R;
  const M = (357.52911 + T * 35999.05029) * R;
  const e = 0.016708634 - T * 0.000042037;
  const C = Math.sin(M) * 1.914602 + Math.sin(2 * M) * 0.019993 + Math.sin(3 * M) * 0.000289;
  const eps = 23.43929 * R;
  const dek = Math.asin(Math.sin(eps) * Math.sin(L + (C - 0.00569) * R)) / R;
  const y = Math.tan(eps / 2) ** 2;
  const denklem =
    (4 / R) *
    (y * Math.sin(2 * L) - 2 * e * Math.sin(M) + 4 * e * y * Math.sin(M) * Math.cos(2 * L) -
      0.5 * y * y * Math.sin(4 * L) - 1.25 * e * e * Math.sin(2 * M));
  return { dek, denklem };
}

/** Kıble açısı (kuzeyden saat yönünde, derece) ve Kâbe'ye uzaklıktan (km) olası koordinatlar: 0, 1 ya da 2 çözüm */
export function kibledenYer(aci, km) {
  if (!Number.isFinite(aci) || !Number.isFinite(km) || km <= 0 || km > 20100) return [];
  const d = km / YER_YARICAPI_KM;
  const t = aci * R;
  const sinK = Math.sin(KABE.enlem * R);
  const A = Math.cos(d);
  const B = Math.sin(d) * Math.cos(t);
  const u = sinK / Math.hypot(A, B);
  if (Math.abs(u) > 1) return [];
  const kayma = Math.atan2(B, A);
  const sonuc = [];
  for (const aday of [Math.asin(u) - kayma, Math.PI - Math.asin(u) - kayma]) {
    const f = Math.atan2(Math.sin(aday), Math.cos(aday));
    if (Math.abs(f) > Math.PI / 2) continue;
    const dl = Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(f), Math.cos(d) - Math.sin(f) * sinK);
    sonuc.push({ enlem: f / R, boylam: sar(KABE.boylam - dl / R) });
  }
  return sonuc;
}

const bicimler = new Map();
/** Saat diliminin UTC farkı (dk) */
export function utcFarki(ms, dilim) {
  if (!bicimler.has(dilim)) {
    bicimler.set(dilim, new Intl.DateTimeFormat('en-US', {
      timeZone: dilim, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    }));
  }
  const p = {};
  for (const { type, value } of bicimler.get(dilim).formatToParts(ms)) p[type] = Number(value);
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 60000) * 60000) / 60000);
}

const dk = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(2, 4));

/** Gündüz uzunluğu (dk); kutup günü/gecesinde null */
function gunduzDk(enlem, dek) {
  const c = (Math.sin(-0.833 * R) - Math.sin(enlem * R) * Math.sin(dek * R)) / (Math.cos(enlem * R) * Math.cos(dek * R));
  return Math.abs(c) >= 1 ? null : (Math.acos(c) / R) * 8;
}

/** Yıllık metni (HHMM×6, 1 Ocak'tan) güneş ölçümlerine çevirir. Çok uzun/kısa günler ölçüm dışı. */
export function olcumler(yil, metin) {
  const liste = [];
  for (let i = 0; i * 24 < metin.length; i++) {
    const g = metin.slice(i * 24, i * 24 + 24);
    const dogus = dk(g.slice(4, 8));
    let batis = dk(g.slice(16, 20));
    if (batis < dogus) batis += 1440;
    const uzunluk = batis - dogus;
    const ms = Date.UTC(yil, 0, 1 + i, 12);
    liste.push({ ms, orta: (dogus + batis) / 2, uzunluk, guvenilir: uzunluk > 330 && uzunluk < 1110, ...gunes(ms) });
  }
  return liste;
}

/** Bu dilim doğruysa vakitlerin gösterdiği boylam ve günler arasındaki dağınıklık (derece) */
export function vakittenBoylam(olcum, dilim) {
  const b = olcum.filter((o) => o.guvenilir).map((o) => {
    // Yerel öğle saatine denk gelen an: yaz saati geçiş gününde de doğru fark alınır
    const fark = utcFarki(o.ms - utcFarki(o.ms, dilim) * 60000, dilim);
    return (720 - o.denklem - (o.orta - fark)) / 4;
  });
  const m = ortanca(b);
  const sapma = b.map((x) => Math.abs(x - m)).sort((x, y) => x - y);
  return { boylam: sar(m), dagilim: sapma.length ? sapma[Math.floor(sapma.length * 0.9)] : Infinity };
}

/** Yaz ve kış gündüzlerinin farkından enlem (temkin payı sadeleşir) */
export function vakittenEnlem(olcum) {
  const g = olcum.filter((o) => o.guvenilir);
  if (g.length < 60) return NaN;
  const sirali = [...g].sort((a, b) => a.dek - b.dek);
  const kis = sirali.slice(0, 20);
  const yaz = sirali.slice(-20);
  const ort = (d, f) => d.reduce((t, o) => t + f(o), 0) / d.length;
  const hedef = ort(yaz, (o) => o.uzunluk) - ort(kis, (o) => o.uzunluk);
  const tahmin = (e) => ort(yaz, (o) => gunduzDk(e, o.dek) ?? 1440) - ort(kis, (o) => gunduzDk(e, o.dek) ?? 0);
  let alt = -75;
  let ust = 75;
  for (let i = 0; i < 40; i++) {
    const orta = (alt + ust) / 2;
    if (tahmin(orta) < hedef) alt = orta;
    else ust = orta;
  }
  return (alt + ust) / 2;
}

export const SINIR = { dagilim: 1.5, boylam: 2, enlem: 2 };

/**
 * @param {{yil:number, metin:string, aci?:number, km?:number, dilimler:string[]}} p
 * @returns {{enlem, boylam, saatDilimi, farkBoylam, farkEnlem, dagilim} | {hata:string}}
 */
export function yeriBul({ yil, metin, aci, km, dilimler }) {
  const olcum = olcumler(yil, metin);
  const vEnlem = vakittenEnlem(olcum);
  const adaylar = kibledenYer(aci, km);
  if (!adaylar.length) return { hata: `kıble bilgisi kullanılamıyor (açı ${aci}, uzaklık ${km})` };
  let en = null;
  for (const dilim of dilimler) {
    const { boylam: vBoylam, dagilim } = vakittenBoylam(olcum, dilim);
    for (const a of adaylar) {
      const farkBoylam = Math.abs(sar(a.boylam - vBoylam));
      const farkEnlem = Number.isFinite(vEnlem) ? Math.abs(a.enlem - vEnlem) : 0;
      const puan = dagilim * 3 + farkBoylam + farkEnlem;
      if (!en || puan < en.puan - 1e-9) en = { ...a, saatDilimi: dilim, farkBoylam, farkEnlem, dagilim, puan };
    }
  }
  const yuvarla = (x) => Math.round(x * 1000) / 1000;
  const ozet = `boylam farkı ${en.farkBoylam.toFixed(2)}°, enlem farkı ${en.farkEnlem.toFixed(2)}°, dağılım ${en.dagilim.toFixed(2)}° (${en.saatDilimi})`;
  // Vakitler ile koordinat ya da yaz saati uyuşmuyorsa şehir yayınlanmaz: yanlış vakit göstermektense hiç göstermeyiz
  if (en.dagilim > SINIR.dagilim || en.farkBoylam > SINIR.boylam || en.farkEnlem > SINIR.enlem) return { hata: `tutarsız: ${ozet}` };
  return { enlem: yuvarla(en.enlem), boylam: yuvarla(en.boylam), saatDilimi: en.saatDilimi, farkBoylam: en.farkBoylam, farkEnlem: en.farkEnlem, dagilim: en.dagilim };
}
