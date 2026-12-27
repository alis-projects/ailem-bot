// A note from the server to the page: a sign-in has just finished. Only the
// server can read the session cookie, so without the note a page would go on
// showing a guest, or the previous customer. It proves nothing: who is signed
// in comes from /api/me. Its value is random, new for every sign-in, and is
// set together with the session: as long as it stays the same, so does the
// customer of the session.
export const SIGNED_IN_COOKIE = 'ailem_signed_in';

export const readSignedInMarker = () =>
  document.cookie.split('; ').find(c => c.startsWith(`${SIGNED_IN_COOKIE}=`))?.slice(SIGNED_IN_COOKIE.length + 1) || null;
export const clearSignedInMarker = () => { document.cookie = `${SIGNED_IN_COOKIE}=; Max-Age=0; path=/`; };
