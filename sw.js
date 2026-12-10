/* ============================================================
   Service Worker — FleetOps
   Cache app-shell dasar supaya bisa dibuka offline / lebih cepat.
   Naikkan CACHE_VERSION di SETIAP rilis APP_VERSION (bukan cuma kalau ada
   perubahan teknis di file ini) -- ini yang memicu sistem popup "Versi Baru
   Tersedia" di index.html. Sejak strategi HTML jadi network-first, isi situs
   sendiri sudah otomatis fresh tanpa ini, TAPI popup notifikasi fitur baru
   tetap butuh sw.js berubah supaya terdeteksi sebagai "ada update".

   v398 -- rilis app v3.356.0 (tombol Hubungkan Data Tujuan lama ke customer). Tidak ada perubahan logika SW.
   v397 -- rilis app v3.355.0 (tombol Gabungkan customer bisa menggabungkan ke baris Data Tujuan). Tidak ada perubahan logika SW.
   v396 -- rilis app v3.354.0 (customer Logistik tidak dibuang saat gagal kirim, kirim ulang otomatis, tampil di Riwayat Perjalanan). Tidak ada perubahan logika SW.
   v395 -- rilis app v3.353.0 (tombol hapus pesan di chat Bot Telegram). Tidak ada perubahan logika SW.
   v394 -- rilis app v3.352.0 (tampilan chat Bot Telegram jadi bubble chat seperti Min Ha). Tidak ada perubahan logika SW.
   v393 -- rilis app v3.351.0 (chat bot dalam aplikasi tersambung ke Worker 3.334.0). Tidak ada perubahan logika SW.
   v392 -- rilis app v3.350.0 (jendela chat Bot Telegram di dalam aplikasi). Tidak ada perubahan logika SW.
   v391 -- rilis app v3.349.0 (tombol pengaturan Hubungkan Sinkronisasi GitHub dihapus dari badge sinkron). Tidak ada perubahan logika SW.
   v390 -- rilis app v3.348.0 (tampilan HP hanya tampilan HP, tampilan admin tidak bisa dibuka di HP). Tidak ada perubahan logika SW.
   v389 -- warna tombol login biru FleetOps + logo baru (icons/icon-512-maskable.png). Tidak ada perubahan logika SW.
   v388 -- rilis app v3.347.0 (login ID Telegram + PIN, sesi 20 jam). Tidak ada perubahan logika SW.
   v387 -- rilis app v3.346.0 (koneksi sinkron GitHub otomatis, tanpa isi form manual). Tidak ada perubahan logika SW.
   v386 -- rilis app v3.345.0 (perbaikan popup Lihat Detail tertutup peta di Lacak Kendaraan). Tidak ada perubahan logika SW.
   v385 -- rilis app v3.344.0 (menu baru Analisa Logistik: kirim sendiri vs mitra, perawatan per tahun, biaya per km, per kota & per mobil). Tidak ada perubahan logika SW.

   v384 -- rilis app v3.343.0 (order ekspedisi internal ke semua sopir + tombol Ambil; berat & tanda "Diambil" di Pilih customer). Tidak ada perubahan logika SW.

   v383 -- rilis app v3.342.0 (kartu Tujuan / Keperluan bisa dilipat, opsional bila ada customer Logistik). Tidak ada perubahan logika SW.

   v382 -- rilis app v3.341.0 (no. resi otomatis pengiriman internal). Tidak ada perubahan logika SW.

   v381 -- rilis app v3.340.0 (Gabungkan customer manual).

   v380 -- rilis app v3.339.0 (saran antrian Logistik di kolom Tujuan + id customer = id Logistik).

   v379 -- rilis app v3.338.0 (Data Customer anti-ganda + pencocokan nama seragam).

   v378 -- rilis app v3.337.0 (Data Customer disamakan dengan Data Tujuan).

   v377 -- rilis app v3.336.0 (menu Data Customer). Tidak ada perubahan logika SW.

   v376 -- PERBAIKAN BUG saat minta pembaruan (lihat catatan "FIX" di bawah):
     FIX 1  Tidak ada lagi clients.claim() -> halaman tidak reload dua kali
            setelah tombol "Cek Update" / pemasangan pertama.
     FIX 2  Precache install memakai cache:"reload" -> worker baru tidak lagi
            menyimpan index.html LAMA dari cache HTTP browser/CDN.
     FIX 3  Response hasil redirect (mis. /index.html -> /) dibersihkan sebelum
            disimpan, supaya tidak error saat dipakai offline untuk navigasi.
     FIX 4  Alamat halaman dengan ?_refresh=... / ?_t=... dinormalkan -> cache
            tidak menumpuk & fallback offline tetap ketemu.
     FIX 5  Penulisan cache dibungkus event.waitUntil -> tidak terputus saat
            worker dihentikan browser.
     FIX 6  Network-first HTML punya batas waktu (jaringan lambat -> pakai
            cache, bukan layar menggantung), dan tidak pernah mengembalikan
            "undefined" (selalu ada jawaban valid).
     FIX 7  sw.js sendiri tidak pernah diambil dari cache.
   ============================================================ */
const CACHE_VERSION = "v398";
const CACHE_NAME = "fleetops-cache-" + CACHE_VERSION;
const NETWORK_TIMEOUT_MS = 6000; // batas tunggu jaringan untuk HTML sebelum pakai cache
// File same-origin yang wajib ada supaya app bisa dibuka offline.
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-192-maskable.png",
  "./icons/icon-512-maskable.png",
  "./icons/splash-boot.png"
];

/* ---------- Helper ---------- */

// Response hasil redirect TIDAK boleh dipakai untuk menjawab navigasi
// (browser menolaknya). Salin menjadi Response biasa sebelum disimpan.
async function cleanResponse(res) {
  if (!res.redirected) return res;
  const body = await res.blob();
  return new Response(body, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers
  });
}

// Kunci cache HTML tanpa query/hash, supaya "/?_refresh=123" dan
// "/index.html?_t=9" tidak membuat entri baru tiap kali.
function htmlCacheKey(url) {
  return new Request(url.origin + url.pathname);
}

// Simpan ke cache (hanya respons sukses 200). Aman dipanggil tanpa await
// asalkan dibungkus event.waitUntil oleh pemanggil.
async function putSafe(key, res) {
  try {
    if (!res || res.status !== 200) return;
    const cache = await caches.open(CACHE_NAME);
    await cache.put(key, await cleanResponse(res));
  } catch (err) {
    console.log("SW: gagal menyimpan cache", err);
  }
}

/* ---------- INSTALL: simpan app-shell ke cache ---------- */
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      // Satu per satu dan abaikan yang gagal, supaya instalasi tidak batal
      // total hanya karena 1 file hilang.
      // cache:"reload" = SELALU ambil dari server, lewati cache HTTP
      // browser/CDN (cache.add biasa bisa menyimpan salinan basi).
      return Promise.all(
        CORE_ASSETS.map(async (url) => {
          try {
            const res = await fetch(new Request(url, { cache: "reload" }));
            if (res && res.status === 200) {
              await cache.put(url, await cleanResponse(res));
            } else {
              console.log("SW: lewati cache (status " + (res && res.status) + ")", url);
            }
          } catch (err) {
            console.log("SW: gagal cache", url, err);
          }
        })
      );
    })
  );
  // SENGAJA TIDAK panggil self.skipWaiting() di sini. Worker baru akan
  // diam menunggu ("waiting") sampai halaman mengirim pesan SKIP_WAITING
  // — dipicu otomatis (untuk update kecil) atau lewat klik "Perbarui
  // Sekarang" di popup (untuk update besar). Ini yang membuat update
  // tidak memaksa reload tiba-tiba di tengah pengguna sedang input data.
});

/* ---------- MESSAGE: terima sinyal "SKIP_WAITING" dari halaman ---------- */
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

/* ---------- ACTIVATE: bersihkan cache versi lama ---------- */
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith("fleetops-cache-") && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  // FIX 1: SENGAJA TIDAK memanggil self.clients.claim().
  // - Saat UPDATE: halaman yang sudah dikontrol worker lama otomatis pindah
  //   ke worker baru begitu worker baru aktif (tanpa claim) -> index.html
  //   tetap menerima "controllerchange" satu kali, sesuai desainnya.
  // - Saat PEMASANGAN PERTAMA (termasuk setelah tombol "Cek Update" yang
  //   menghapus semua registrasi lalu memuat ulang): claim() membuat halaman
  //   tiba-tiba "berganti pengontrol" -> index.html menjalankan reload KEDUA
  //   yang tidak perlu. Tanpa claim, halaman aman; worker mengontrol di
  //   navigasi berikutnya, dan cache sudah terisi sejak install.
});

/* ---------- FETCH ----------
   DUA strategi berbeda tergantung jenis file — ini perbaikan penting dari
   versi sebelumnya:

   1) HTML (index.html / navigasi halaman): NETWORK-FIRST. Selalu coba ambil
      versi TERBARU dulu selama online; cache cuma jadi cadangan kalau
      benar-benar offline (atau jaringan terlalu lambat). Sebelumnya HTML
      ikut strategi cache-dulu di bawah, akibatnya pengguna selalu melihat
      versi "1 kunjungan ketinggalan".

   2) File lain (ikon, manifest, dll): tetap stale-while-revalidate (cache
      dulu biar cepat, sambil diam-diam ambil versi baru buat nanti) —
      karena file ini jarang berubah, kecepatan lebih penting di sini. */
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  const isSameOrigin = url.origin === self.location.origin;
  if (!isSameOrigin) return; // biarkan lewat langsung (font Google, dll)

  // Request khusus pengecekan update (dari getUpdateInfo()/forceCheckUpdate()
  // di index.html) sengaja DILEWATKAN dari cache sama sekali.
  if (url.searchParams.has("_swbypass") || url.searchParams.has("_forcecheck")) return;

  // FIX 7: sw.js tidak pernah disajikan dari cache (selalu langsung ke jaringan).
  if (url.pathname.endsWith("/sw.js")) return;

  // Range request (video/audio) tidak cocok dengan cache -> langsung jaringan.
  if (req.headers.has("range")) return;

  const isHTML =
    req.mode === "navigate" ||
    url.pathname === "/" ||
    url.pathname.endsWith("/") ||
    url.pathname.endsWith("index.html") ||
    (req.headers.get("accept") || "").includes("text/html");

  if (isHTML) {
    event.respondWith(handleHTML(event, req, url));
    return;
  }

  event.respondWith(handleAsset(event, req));
});

async function handleHTML(event, req, url) {
  const key = htmlCacheKey(url);

  const networkFetch = fetch(req).then((res) => {
    // FIX 5: simpan ke cache di belakang layar tapi tetap dijaga waitUntil.
    if (res && res.status === 200) event.waitUntil(putSafe(key, res.clone()));
    return res;
  });

  const findCached = async () =>
    (await caches.match(key)) ||
    (await caches.match(req, { ignoreSearch: true })) ||
    (await caches.match("./index.html")) ||
    (await caches.match("./"));

  try {
    // FIX 6: kalau jaringan terlalu lambat DAN ada cache -> pakai cache dulu.
    // Fetch tetap berjalan & memperbarui cache untuk kunjungan berikutnya.
    const timeout = new Promise((resolve) =>
      setTimeout(() => resolve("timeout"), NETWORK_TIMEOUT_MS)
    );
    const first = await Promise.race([networkFetch, timeout]);
    if (first !== "timeout") return first;

    const cached = await findCached();
    if (cached) {
      networkFetch.catch(() => {}); // cegah unhandled rejection
      return cached;
    }
    return await networkFetch; // tidak ada cache -> tunggu jaringan apa adanya
  } catch (err) {
    // offline -> baru pakai cache sebagai cadangan
    const cached = await findCached();
    if (cached) return cached;
    return new Response(
      "<!doctype html><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
        "<title>Offline</title><body style=\"font-family:sans-serif;padding:24px\">" +
        "<h3>Sedang offline</h3><p>Aplikasi belum tersimpan untuk dipakai offline. " +
        "Sambungkan internet lalu muat ulang halaman.</p></body>",
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }
}

async function handleAsset(event, req) {
  const cached = await caches.match(req);

  const networkFetch = fetch(req)
    .then((res) => {
      if (res && res.status === 200) event.waitUntil(putSafe(req, res.clone()));
      return res;
    })
    .catch(() => null);

  if (cached) {
    event.waitUntil(networkFetch); // perbarui cache di belakang layar
    return cached;
  }
  const res = await networkFetch;
  // FIX 6: tidak pernah mengembalikan undefined -> error jaringan yang jelas.
  return res || Response.error();
}
