// Ganti query URL (filter, search, pagination, ?id=) di halaman YANG SAMA
// tanpa request ke server. useSearchParams() & tombol Back tetap jalan -
// Next.js mengintegrasikan window.history.pushState/replaceState.
//
// Kenapa bukan router.push/replace: setelah deploy, Next.js mendeteksi versi
// server berbeda dari versi tab lalu memaksa full page reload - modal yang
// terbuka & isian form hilang hanya karena user mengganti filter. Semua
// halaman list mengambil datanya di browser, jadi request itu memang tidak
// dibutuhkan.
//
// JANGAN dipakai untuk pindah halaman, atau kalau page.tsx-nya membaca
// searchParams di server.

interface QueryUrlOptions {
  /** Default true, sama seperti router.push. */
  scroll?: boolean;
}

const scrollToTop = ({ scroll = true }: QueryUrlOptions) => {
  if (scroll) window.scrollTo({ top: 0, behavior: "instant" });
};

export function pushQueryUrl(url: string, options: QueryUrlOptions = {}) {
  window.history.pushState(null, "", url);
  scrollToTop(options);
}

export function replaceQueryUrl(url: string, options: QueryUrlOptions = {}) {
  window.history.replaceState(null, "", url);
  scrollToTop(options);
}
