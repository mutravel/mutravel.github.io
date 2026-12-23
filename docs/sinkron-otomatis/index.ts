// MU Travel — sinkron paket dari web resmi ke Supabase.
// Dipasang sebagai Supabase Edge Function bernama: sinkron-paket
// Sumber hanya travelmunyata.com. Tulis database memakai service role bawaan
// Edge Function (SUPABASE_SERVICE_ROLE_KEY), tidak pernah dikirim ke browser.

const SUMBER = "https://travelmunyata.com";
const BULAN = {
  januari: "01", februari: "02", maret: "03", april: "04", mei: "05",
  juni: "06", juli: "07", agustus: "08", september: "09", oktober: "10",
  november: "11", desember: "12",
};

function bersihHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, "\n")
    .replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"').replace(/&nbsp;/g, " ")
    .split("\n").map((x) => x.trim()).filter(Boolean).join("\n");
}

function angkaRp(s) {
  if (!s) return null;
  const n = Number(String(s).replace(/[^\d]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function tanggalIndonesia(s) {
  const m = String(s || "").match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  if (!m) return null;
  const bln = BULAN[m[2].toLowerCase()];
  return bln ? `${m[3]}-${bln}-${m[1].padStart(2, "0")}` : null;
}

function ambilSetelah(teks, label) {
  const baris = teks.split("\n");
  const i = baris.findIndex((x) => x.toLowerCase() === label.toLowerCase());
  return i >= 0 && baris[i + 1] ? baris[i + 1].trim() : null;
}

async function ambilHalaman(url) {
  const r = await fetch(url, {
    headers: { "user-agent": "MU Travel sinkron paket (mutravel.github.io)" },
  });
  if (!r.ok) throw new Error(`Gagal ambil ${url}: HTTP ${r.status}`);
  return await r.text();
}

export async function bacaPaketResmi() {
  const htmlDaftar = await ambilHalaman(`${SUMBER}/layanan`);
  const tautan = [];
  const terlihat = new Set();
  for (const m of htmlDaftar.matchAll(/href="(\/paket\/([^"?]+)\?departureId=(\d+))"/g)) {
    const id = Number(m[3]);
    if (terlihat.has(id)) continue;
    terlihat.add(id);
    tautan.push({ departure_id: id, slug: m[2], url_detail: SUMBER + m[1] });
  }
  if (tautan.length < 3) throw new Error(`Paket terbaca terlalu sedikit: ${tautan.length}`);

  const teksDaftar = bersihHtml(htmlDaftar);
  const paket = [];
  for (const t of tautan) {
    const html = await ambilHalaman(t.url_detail);
    const teks = bersihHtml(html);
    const baris = teks.split("\n");

    // Judul paket: baris sesudah tipe paket (Ruby/Arafah/Pahala/dst) di awal,
    // cadangan dari <title>.
    const judulTitle = (html.match(/<title>([^<]+)<\/title>/i)?.[1] || "")
      .replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&")
      .replace(/\s*[-|]\s*MU Travel.*$/i, "").trim();
    const tanggalDetail = teks.match(/\b(20\d{2}-\d{2}-\d{2})\b/)?.[1] || null;
    const durasi = Number(teks.match(/\b(\d+)\s+Hari\b/i)?.[1] || 0) || null;
    const sisaSeat = Number(ambilSetelah(teks, "Sisa Seat")?.replace(/[^\d]/g, "") || 0);
    const harga = (label) => angkaRp(teks.match(new RegExp(label + "\\s+Rp\\s*([\\d.]+)", "i"))?.[1]);
    let hargaQuad = harga("Quad");
    let hargaTriple = harga("Triple");
    let hargaDouble = harga("Double");
    if (!hargaQuad) hargaQuad = angkaRp(ambilSetelah(teks, "Harga Mulai Dari"));

    // Tanggal versi daftar, untuk mendeteksi konflik daftar vs detail.
    let tanggalDaftar = null;
    const posisiNama = judulTitle ? teksDaftar.indexOf(judulTitle) : -1;
    if (posisiNama >= 0) {
      const potong = teksDaftar.slice(posisiNama, posisiNama + 700);
      tanggalDaftar = tanggalIndonesia(potong.match(/Keberangkatan:\s*([^\n]+)/i)?.[1]);
    }

    const catatan = [];
    let status = "aktif";
    const hariIni = new Date().toISOString().slice(0, 10);
    const tanggalPakai = tanggalDaftar || tanggalDetail;
    if (!tanggalPakai || tanggalPakai < hariIni) status = "lewat";
    else if (!sisaSeat || !hargaQuad) status = "sold";
    if (tanggalDaftar && tanggalDetail && tanggalDaftar !== tanggalDetail) {
      status = "perlu_verifikasi";
      catatan.push(`Daftar web ${tanggalDaftar} tetapi halaman detail menulis ${tanggalDetail}; bot/mini web menahan paket ini sebelum diverifikasi.`);
    }
    // Harga tidak wajar (mis. Rp52.790.002) dikosongkan, bukan dikutip.
    for (const [nama, nilai, set] of [
      ["Quad", hargaQuad, (v) => hargaQuad = v],
      ["Triple", hargaTriple, (v) => hargaTriple = v],
      ["Double", hargaDouble, (v) => hargaDouble = v],
    ]) {
      if (nilai && nilai % 1000 !== 0) {
        catatan.push(`Harga ${nama} di web tertulis Rp${nilai.toLocaleString("id-ID")} (tidak wajar); dikosongkan sampai diverifikasi.`);
        set(null);
      }
    }
    if (status === "aktif" && !hargaQuad) status = "perlu_verifikasi";

    const brosur = html.match(/api\.travelmunyata\.com(?:%2F|\/)storage(?:%2F|\/)departure-brosur(?:%2F|\/)([A-Za-z0-9._-]+)/)?.[1];

    paket.push({
      departure_id: t.departure_id,
      // Slug web resmi bisa sama untuk beberapa departure; buat unik per departure.
      slug: `${t.slug}-${t.departure_id}`,
      nama_paket: judulTitle || t.slug,
      tipe: (() => {
        for (let i = 1; i < baris.length; i++) {
          if (baris[i].toLowerCase() !== (judulTitle || "").toLowerCase()) continue;
          if (/^20\d{2}-\d{2}-\d{2}$/.test(baris[i + 1] || "") && baris[i - 1].length <= 30) return baris[i - 1];
        }
        return null;
      })(),
      jenis: "umroh",
      tanggal_berangkat: tanggalPakai,
      durasi_hari: durasi,
      maskapai: ambilSetelah(teks, "Maskapai"),
      bandara: ambilSetelah(teks, "Berangkat"),
      hotel_makkah: ambilSetelah(teks, "Hotel Makkah"),
      hotel_madinah: ambilSetelah(teks, "Hotel Madinah"),
      sisa_seat: sisaSeat,
      harga_quad: hargaQuad,
      harga_triple: hargaTriple,
      harga_double: hargaDouble,
      url_brosur: brosur ? `https://api.travelmunyata.com/storage/departure-brosur/${brosur}` : null,
      url_detail: t.url_detail,
      status,
      catatan: catatan.length ? catatan.join(" ") : null,
    });
  }
  return paket;
}

async function rest(path, options = {}) {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_URL / SERVICE_ROLE_KEY tidak tersedia di Edge Function");
  const r = await fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: key,
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
      ...(options.headers || {}),
    },
  });
  const teks = await r.text();
  if (!r.ok) throw new Error(`Supabase ${path}: HTTP ${r.status} ${teks.slice(0, 300)}`);
  return teks ? JSON.parse(teks) : null;
}

Deno.serve(async (req) => {
  const json = (obj, status = 200) => new Response(JSON.stringify(obj, null, 2), {
    status, headers: { "content-type": "application/json" },
  });
  let logId = null;
  try {
    const url = new URL(req.url);
    const paket = await bacaPaketResmi();
    if (url.searchParams.get("dry") === "1") {
      return json({ ok: true, dry: true, ditemukan: paket.length, paket });
    }

    // Anti-spam pemicu publik: sinkron sukses terakhir <10 menit = lewati.
    const terakhir = await rest("mu_sinkron_log?select=selesai_at,status&status=eq.sukses&order=selesai_at.desc&limit=1");
    if (terakhir?.[0]?.selesai_at && Date.now() - Date.parse(terakhir[0].selesai_at) < 10 * 60 * 1000) {
      return json({ ok: true, dilewati: true, alasan: "sinkron terakhir kurang dari 10 menit lalu" });
    }

    const log = await rest("mu_sinkron_log", {
      method: "POST",
      headers: { prefer: "return=representation" },
      body: JSON.stringify({ sumber: "travelmunyata.com/layanan", status: "berjalan" }),
    });
    logId = log?.[0]?.id;

    const lama = await rest("mu_paket?select=departure_id,hash_sumber,status");
    const petaLama = new Map((lama || []).map((x) => [x.departure_id, x]));
    let baru = 0, berubah = 0;
    const sekarang = new Date().toISOString();
    const baris = [];
    for (const p of paket) {
      const hash = JSON.stringify(p);
      const ada = petaLama.get(p.departure_id);
      if (!ada) baru++;
      else if (ada.hash_sumber !== hash) berubah++;
      baris.push({ ...p, hash_sumber: hash, terakhir_sinkron: sekarang, updated_at: sekarang });
    }
    await rest("mu_paket?on_conflict=departure_id", {
      method: "POST",
      headers: { prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(baris),
    });

    // Paket yang hilang dari web resmi dinonaktifkan, tidak dihapus.
    const idResmi = new Set(paket.map((x) => x.departure_id));
    const hilang = (lama || []).filter((x) => x.departure_id && !idResmi.has(x.departure_id) && x.status !== "nonaktif");
    for (const h of hilang) {
      await rest(`mu_paket?departure_id=eq.${h.departure_id}`, {
        method: "PATCH",
        headers: { prefer: "return=minimal" },
        body: JSON.stringify({ status: "nonaktif", terakhir_sinkron: sekarang, updated_at: sekarang }),
      });
    }

    const konflik = paket.filter((x) => x.catatan)
      .map((x) => `${x.departure_id} ${x.nama_paket}: ${x.catatan}`).join("\n") || null;
    if (logId) await rest(`mu_sinkron_log?id=eq.${logId}`, {
      method: "PATCH",
      headers: { prefer: "return=minimal" },
      body: JSON.stringify({
        selesai_at: sekarang, paket_ditemukan: paket.length, paket_baru: baru,
        paket_berubah: berubah, paket_nonaktif: hilang.length, konflik, status: "sukses",
      }),
    });
    return json({ ok: true, ditemukan: paket.length, baru, berubah, nonaktif: hilang.length, konflik });
  } catch (e) {
    if (logId) {
      try {
        await rest(`mu_sinkron_log?id=eq.${logId}`, {
          method: "PATCH", headers: { prefer: "return=minimal" },
          body: JSON.stringify({ selesai_at: new Date().toISOString(), status: "gagal", pesan_error: String(e?.message || e) }),
        });
      } catch (_) { /* log gagal tidak menutupi error utama */ }
    }
    return json({ ok: false, error: String(e?.message || e) }, 500);
  }
});
