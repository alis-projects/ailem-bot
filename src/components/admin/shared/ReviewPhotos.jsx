import { useEffect, useState } from 'react';
import { supabase } from '../../../lib/supabase';

// Photos of a review in «Sharhlar». Photos uploaded through the server
// (/api/review-photos/<id>) are private until the review is approved, so the
// admin loads them with the admin session token. Anything else (older links)
// is not loaded — only shown as a link the admin can check.
const OWN = /^\/api\/review-photos\/[0-9a-f-]{36}$/i;

export default function ReviewPhotos({ images }) {
  const list = Array.isArray(images) ? images : [];
  const [shown, setShown] = useState({}); // url → object URL | 'error'

  useEffect(() => {
    let alive = true;
    const created = [];
    (async () => {
      const own = list.filter((u) => OWN.test(u));
      if (!own.length) return;
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      for (const url of own) {
        try {
          const res = await fetch(url, { cache: 'no-store', headers: token ? { Authorization: `Bearer ${token}` } : {} });
          if (!res.ok) throw new Error(String(res.status));
          const objectUrl = URL.createObjectURL(await res.blob());
          created.push(objectUrl);
          if (alive) setShown((s) => ({ ...s, [url]: objectUrl }));
        } catch {
          if (alive) setShown((s) => ({ ...s, [url]: 'error' }));
        }
      }
    })();
    return () => { alive = false; created.forEach((u) => URL.revokeObjectURL(u)); };
  }, [list.join('|')]);

  if (!list.length) return null;
  return (
    <div className="mb-4" data-review-photos>
      <p className="a-faint" style={{ fontSize: 11, textTransform: 'uppercase', fontWeight: 500, marginBottom: 6 }}>
        Rasmlar ({list.length})
      </p>
      <div className="flex flex-wrap gap-2">
        {list.map((url, index) => {
          if (!OWN.test(url)) {
            return (
              <span key={url} className="a-pill a-pill-warn" title={url} style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                Tashqi havola: {url}
              </span>
            );
          }
          const src = shown[url];
          if (src === 'error') return <span key={url} className="a-pill a-pill-danger">Rasm yuklanmadi</span>;
          return src
            ? <a key={url} href={src} target="_blank" rel="noreferrer"><img src={src} alt={`Sharh rasmi ${index + 1}`} data-photo-loaded className="w-24 h-24 object-cover rounded-lg" style={{ border: '1px solid var(--border)' }} /></a>
            : <span key={url} className="a-faint" style={{ fontSize: 12 }}>Yuklanmoqda...</span>;
        })}
      </div>
    </div>
  );
}
