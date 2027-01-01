// Yurt dışı şehirlerin koordinatını ve saat dilimini vakitlerden bulur (ağ kullanmaz).
//
// Diyanet API koordinat vermez; kıble açısını da tam dereceye yuvarlar (oradan çıkan yer 100 km sapabiliyor).
// Vakitlerin kendisi daha kesindir: güneşin doğuşu ile batışının ortası boylamı, yaz/kış gündüz farkı enlemi
// verir (bir yılın ortalamasıyla 1–3 km). Birden çok saat dilimi olan ülkelerde doğru dilim, günler arası
// tutarlılık (yaz saati), Diyanet'in bildirdiği UTC farkı ve Kâbe'ye uzaklıkla seçilir.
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

/** Kâbe'ye kuş uçuşu uzaklık (km) */
export function kabeyeUzaklik(enlem, boylam) {
  const c = Math.sin(enlem * R) * Math.sin(KABE.enlem * R) +
    Math.cos(enlem * R) * Math.cos(KABE.enlem * R) * Math.cos((boylam - KABE.boylam) * R);
  return YER_YARICAPI_KM * Math.acos(Math.max(-1, Math.min(1, c)));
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

/** Yıllık metnin saatlerini `kaynak` diliminden `hedef` dilimine çevirir (anlar değişmez, yazılış değişir) */
export function dilimeCevir(yil, metin, kaynak, hedef) {
  let sonuc = '';
  for (let i = 0; i * 24 < metin.length; i++) {
    const oglen = Date.UTC(yil, 0, 1 + i, 12);
    const an = oglen - utcFarki(oglen, kaynak) * 60000;
    const kayma = utcFarki(an, hedef) - utcFarki(an, kaynak);
    for (let k = 0; k < 24; k += 4) {
      const t = (dk(metin.slice(i * 24 + k, i * 24 + k + 4)) + kayma + 1440) % 1440;
      sonuc += String(Math.floor(t / 60)).padStart(2, '0') + String(t % 60).padStart(2, '0');
    }
  }
  return sonuc;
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

/** Günler arası dağınıklık bundan büyükse vakitler bu saat dilimine (yaz saati kuralına) uymuyor demektir */
export const DAGILIM_SINIRI = 1;

/**
 * @param {object} p
 * @param {string[]} p.dilimler   ülkede olabilecek saat dilimleri
 * @param {number} [p.gmtOcak]    Diyanet'in 1 Ocak için bildirdiği UTC farkı (saat)
 * @param {number} [p.gmtTemmuz]  aynısı 1 Temmuz için
 * @param {number} [p.km]         Diyanet'in bildirdiği Kâbe uzaklığı (yalnızca çok dilimli ülkelerde istenir)
 * @returns {{enlem, boylam, saatDilimi, dagilim, kmFark} | {hata:string}}
 */
export function yeriBul({ yil, metin, dilimler, gmtOcak, gmtTemmuz, km }) {
  const olcum = olcumler(yil, metin);
  const enlem = vakittenEnlem(olcum);
  if (!Number.isFinite(enlem) || Math.abs(enlem) > 74) return { hata: 'vakitlerden enlem bulunamadı' };
  const uyar = (gmt, ay, dilim) => !Number.isFinite(gmt) || utcFarki(Date.UTC(yil, ay, 1, 12), dilim) === gmt * 60;
  let en = null;
  for (const dilim of dilimler) {
    const { boylam, dagilim } = vakittenBoylam(olcum, dilim);
    // Diyanet güney yarımkürede uzaklığı enlemi kuzeydeymiş gibi hesaplıyor (Perth 7.499 km): ikisi de kabul
    const kmFark = Number.isFinite(km)
      ? Math.min(Math.abs(kabeyeUzaklik(enlem, boylam) - km), Math.abs(kabeyeUzaklik(Math.abs(enlem), boylam) - km)) : 0;
    const puan = dagilim * 10 + (uyar(gmtOcak, 0, dilim) ? 0 : 1) + (uyar(gmtTemmuz, 6, dilim) ? 0 : 1) + kmFark / 300;
    if (!en || puan < en.puan - 1e-9) en = { boylam, saatDilimi: dilim, dagilim, kmFark, puan };
  }
  // Yanlış vakit göstermektense şehir hiç yayınlanmaz
  if (!(en.dagilim <= DAGILIM_SINIRI)) return { hata: `vakitler saat dilimine uymuyor (${en.saatDilimi}, dağılım ${en.dagilim.toFixed(2)}°)` };
  if (dilimler.length > 1 && en.puan - en.dagilim * 10 > 2.2) return { hata: `saat dilimi belirsiz (${en.saatDilimi}, uzaklık farkı ${Math.round(en.kmFark)} km)` };
  const yuvarla = (x) => Math.round(x * 1000) / 1000;
  return { enlem: yuvarla(enlem), boylam: yuvarla(en.boylam), saatDilimi: en.saatDilimi, dagilim: yuvarla(en.dagilim), kmFark: Math.round(en.kmFark) };
}
