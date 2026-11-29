import { useContext, useEffect, useMemo, useState } from 'react';
import { AdminContext } from '../../../context/AdminContext';
import { summarizeBonusAccount, formatTashkent, checkText } from '../../../utils/userBonusAccount';
import { statusLabelUz } from '../../../utils/orderCard';
import { formatPrice } from '../../../utils/helpers';

const PAGE = 50;

// Bonus balance, open debt, bonus history and orders of one customer.
// Admin panel only; the data itself is admin-only in the database (RLS).
export default function UserBonusCard({ user, onOpenOrder }) {
  const { orders, getUserBonusAccount } = useContext(AdminContext);
  const [account, setAccount] = useState(null);
  const [error, setError] = useState(null);
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    let active = true;
    setAccount(null);
    setError(null);
    Promise.resolve()
      .then(() => getUserBonusAccount(user.id))
      .then(a => { if (active) setAccount(a); })
      .catch(e => { if (active) setError(e?.message || 'error'); });
    return () => { active = false; };
  }, [user.id, user.bonusPoints, getUserBonusAccount]);

  const userOrders = useMemo(
    () => (orders || [])
      .filter(o => String(o.userId ?? o.user_id) === String(user.id))
      .sort((a, b) => new Date(b.createdAt || b.created_at) - new Date(a.createdAt || a.created_at)),
    [orders, user.id]
  );

  const OrderLink = ({ id, number }) => (
    id
      ? <button type="button" className="a-link" style={{ color: 'var(--accent)', background: 'none', border: 'none', padding: 0, cursor: 'pointer' }} onClick={() => onOpenOrder?.(id)} title="Buyurtmani ochish">#{number || id}</button>
      : null
  );

  if (error) {
    // a failed read is its own state: never shown as an empty history
    return <div role="alert" data-check="load_error" className="text-sm" style={{ color: 'var(--danger)' }}>Bonus tarixini yuklab bo'lmadi — balans va qarz tekshirilmadi. Qayta oching.</div>;
  }
  if (!account) {
    return <div className="text-sm a-muted">Bonus tarixi yuklanmoqda...</div>;
  }

  const s = summarizeBonusAccount(user, account);
  const rows = [...s.rows].reverse();   // newest first

  return (
    <div className="space-y-4" aria-label="Mijoz bonus hisobi">
      <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
        <div>
          <p className="a-faint" style={{ fontSize: 11, textTransform: 'uppercase', fontWeight: 500, marginBottom: 4 }}>Bonus balansi</p>
          <p className="a-num" style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>{s.balance} ball</p>
        </div>
        <div>
          <p className="a-faint" style={{ fontSize: 11, textTransform: 'uppercase', fontWeight: 500, marginBottom: 4 }}>Bonus qarzi</p>
          <p className="a-num" style={{ fontSize: 16, fontWeight: 700, margin: 0, color: s.debtTotal > 0 ? 'var(--danger)' : 'var(--text)' }}>
            {s.debtTotal > 0 ? `${s.debtTotal} ball` : "Yo'q"}
          </p>
        </div>
        <div>
          <p className="a-faint" style={{ fontSize: 11, textTransform: 'uppercase', fontWeight: 500, marginBottom: 4 }}>Tarix bilan solishtirish</p>
          <p data-check={s.check} style={{ fontSize: 13, margin: 0, color: s.check === 'mismatch' || s.check === 'unconfirmed' ? 'var(--danger)' : 'var(--text)' }}>
            {checkText(s)}
            {!s.complete && ' (tarix to\'liq yuklanmadi)'}
          </p>
        </div>
      </div>

      {s.openDebts.length > 0 && (
        <div role="group" aria-label="Ochiq bonus qarzlari" className="text-sm space-y-1">
          <div className="font-medium">Ochiq qarzlar</div>
          {s.openDebts.map(d => (
            <div key={d.id} style={{ color: 'var(--danger)' }}>
              {d.remaining} ball qoldi ({d.amount} dan) — {d.role === 'buyer' ? 'qaytarilgan xarid bonusi' : 'qaytarilgan taklif komissiyasi'}, buyurtma <OrderLink id={d.orderId} number={d.orderNumber} />
            </div>
          ))}
        </div>
      )}

      <div role="group" aria-label="Bonus operatsiyalari tarixi" className="text-sm">
        <div className="font-medium mb-1">Bonus tarixi ({rows.length})</div>
        {rows.length === 0 ? (
          <div className="a-muted">Bonus operatsiyalari yozilmagan</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="a-table" style={{ fontSize: 12.5 }}>
              <thead>
                <tr><th>Vaqt (Toshkent)</th><th>Operatsiya</th><th>Ball</th><th>Qoldiq</th><th>Buyurtma</th><th>Sabab / kim</th></tr>
              </thead>
              <tbody>
                {rows.slice(0, shown).map(r => (
                  <tr key={r.id}>
                    <td className="a-num">{formatTashkent(r.at)}</td>
                    <td>{r.label}</td>
                    <td className="a-num" style={{ color: r.sign > 0 ? 'var(--ok)' : r.sign < 0 ? 'var(--danger)' : 'var(--text-2)' }}>
                      {r.sign > 0 ? '+' : r.sign < 0 ? '−' : ''}{r.amount}{r.sign === 0 ? (r.debtEffect > 0 ? ' (qarz +)' : ' (qarz −)') : ''}
                    </td>
                    <td className="a-num">{r.balanceAfter ?? '—'}</td>
                    <td>{r.orderId ? <OrderLink id={r.orderId} number={r.orderNumber} /> : '—'}</td>
                    <td>{[r.reason, r.actor].filter(Boolean).join(' · ') || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > shown && (
              <button type="button" className="a-btn mt-2" onClick={() => setShown(n => n + PAGE)}>Yana ko'rsatish ({rows.length - shown})</button>
            )}
          </div>
        )}
      </div>

      <div role="group" aria-label="Mijoz buyurtmalari" className="text-sm">
        <div className="font-medium mb-1">Buyurtmalar ({userOrders.length})</div>
        {userOrders.length === 0 ? (
          <div className="a-muted">Buyurtmalar yo'q</div>
        ) : (
          <div className="space-y-1">
            {userOrders.map(o => (
              <div key={o.dbId || o.id} className="flex flex-wrap gap-x-3">
                <OrderLink id={o.dbId || o.id} number={o.id} />
                <span className="a-muted">{formatTashkent(o.createdAt || o.created_at)}</span>
                <span>{statusLabelUz(o.status)}</span>
                <span className="a-num">{formatPrice(o.total || 0)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
