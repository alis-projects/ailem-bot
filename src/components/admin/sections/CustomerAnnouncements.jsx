'use client';

import { useContext, useRef, useState } from 'react';
import { AdminContext } from '../../../context/AdminContext';
import { useConfirm } from '../../../context/ConfirmContext';
import { useToast } from '../../../context/ToastContext';
import { supabase } from '../../../lib/supabase';

export default function CustomerAnnouncements() {
  const { products = [] } = useContext(AdminContext) || {};
  const confirm = useConfirm();
  const toast = useToast();
  const attempt = useRef(null);
  const publishing = useRef(false);
  const [kind, setKind] = useState('new_product');
  const [productId, setProductId] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const available = products.filter(product => product.visible !== false);
  const product = available.find(item => item.id === productId);
  const canPublish = title.trim() && body.trim() && (kind === 'sale' || product);

  async function publish(event) {
    event.preventDefault();
    if (!canPublish || publishing.current) return;
    publishing.current = true;
    setBusy(true);
    try {
      const draft = { kind, productId: product?.id ?? null, title: title.trim(), body: body.trim() };
      const approved = await confirm({
        title: draft.title,
        message: [draft.body, product?.name, 'Ilovada e’lon qilinsinmi?'].filter(Boolean).join('\n\n'),
        confirmText: 'E’lon qilish',
        cancelText: 'Bekor qilish',
      });
      if (!approved) return;
      const signature = JSON.stringify(draft);
      if (attempt.current?.signature !== signature) {
        attempt.current = { signature, id: crypto.randomUUID() };
      }
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Admin session required');
      const response = await fetch('/api/admin/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ...draft, id: attempt.current.id }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        if (result.error === 'ALREADY_PUBLISHED') {
          toast.error('Bu mahsulot uchun e’lon allaqachon yuborilgan.');
          return;
        }
        throw new Error('Publish failed');
      }
      attempt.current = null;
      setTitle('');
      setBody('');
      toast.success('Bildirishnoma e’lon qilindi.');
    } catch {
      toast.error('E’lon qilib bo‘lmadi. Qayta urinib ko‘ring.');
    } finally {
      publishing.current = false;
      setBusy(false);
    }
  }

  return (
    <form className="a-card p-6 space-y-4" onSubmit={publish}>
      <h3 className="text-xl font-bold">Ilova bildirishnomalari</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-1">
          Turi
          <select className="a-input" value={kind} onChange={event => setKind(event.target.value)} disabled={busy}>
            <option value="new_product">Yangi mahsulot</option>
            <option value="sale">Aksiya</option>
          </select>
        </label>
        <label className="grid gap-1">
          Mahsulot
          <select className="a-input" value={productId} onChange={event => setProductId(event.target.value)} disabled={busy}>
            <option value="">{kind === 'sale' ? 'Barcha mahsulotlar' : 'Mahsulotni tanlang'}</option>
            {available.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
      </div>
      <label className="grid gap-1">
        Sarlavha
        <input className="a-input" value={title} maxLength={100} required onChange={event => setTitle(event.target.value)} disabled={busy} />
      </label>
      <label className="grid gap-1">
        Xabar
        <textarea className="a-input" rows={3} value={body} maxLength={500} required onChange={event => setBody(event.target.value)} disabled={busy} />
      </label>
      <button type="submit" className="a-btn a-btn-primary" disabled={!canPublish || busy}>
        Ko‘rib chiqish va e’lon qilish
      </button>
    </form>
  );
}
