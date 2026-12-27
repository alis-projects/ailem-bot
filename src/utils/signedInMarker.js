// A note from the server to the page: a sign-in has just finished. Only the
// server can read the session cookie, so without the note a page would go on
// showing a guest, or the previous customer. It holds no data and proves
// nothing: who is signed in comes from /api/me.
export const SIGNED_IN_COOKIE = 'ailem_signed_in';

export const hasSignedInMarker = () => document.cookie.split('; ').includes(`${SIGNED_IN_COOKIE}=1`);
export const clearSignedInMarker = () => { document.cookie = `${SIGNED_IN_COOKIE}=; Max-Age=0; path=/`; };
