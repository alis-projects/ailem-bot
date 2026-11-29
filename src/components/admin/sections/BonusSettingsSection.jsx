import { useState, useEffect, useCallback } from 'react';
import { Gift } from 'lucide-react';
import { saveToLocalStorage } from '../../../utils/helpers';
import { settingsAPI } from '../../../services/api';
import { useToast } from '../../../context/ToastContext';

// «Bonus sozlamalari». Typing only changes the form; the percentages are
// saved on the server when «Saqlash» is pressed, after checking every field.
// An empty field is an error; an explicitly entered 0 switches that bonus
// off (the payment functions use the saved 0, fix-bonus-zero-percent.sql).

const FIELDS = [
  {
    key: 'referralCommission',
    title: '🎁 Taklif komissiyasi foizi',
    hint: "Taklif qilingan foydalanuvchining birinchi buyurtmasi tasdiqlanganda taklif qilgan shaxsga o'tkaziladigan buyurtma summasining foizi",
    off: "Taklif komissiyasi o'chirilgan: taklif qilgan shaxsga hech narsa berilmaydi"
  },
  {
    key: 'purchaseBonus',
    title: '💰 Xarid bonusi foizi',
    hint: 'Barcha foydalanuvchilarga bonus ball sifatida beriladigan xarid summasining foizi',
    off: "Xarid bonusi o'chirilgan: xarid uchun bonus ball berilmaydi"
  }
];

// '' → error; whole numbers 0…100 → number
export function parsePercent(raw) {
  const s = String(raw ?? '').trim();
  if (s === '') return { error: "Foizni kiriting (bonusni o'chirish uchun 0)" };
  if (!/^\d{1,3}$/.test(s) || Number(s) > 100) return { error: '0 dan 100 gacha butun son kiriting' };
  return { value: Number(s) };
}

const toDraft = (cfg) => ({
  referralCommission: String(cfg.referralCommission),
  purchaseBonus: String(cfg.purchaseBonus)
});

const ERROR_TEXT = { forbidden: "ruxsat yo'q", invalid: "noto'g'ri qiymat" };
const fmt = (n) => Math.round(n).toLocaleString('ru-RU');

const BonusSettingsSection = () => {
  const [saved, setSaved] = useState(null);   // what the server has
  const [draft, setDraft] = useState(null);   // what the form shows
  const [loadError, setLoadError] = useState(null);
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('Request timeout')), 10000));
      const settings = await Promise.race([settingsAPI.getAdminSettings(), timeout]);
      const cfg = settings?.bonus_config;
      const next = { purchaseBonus: Number(cfg?.purchaseBonus), referralCommission: Number(cfg?.referralCommission) };
      if (!cfg || !Number.isFinite(next.purchaseBonus) || !Number.isFinite(next.referralCommission)) {
        throw new Error('bonus_config missing');
      }
      setSaved(next);
      setDraft(toDraft(next));
      saveToLocalStorage('bonusConfig', next);
    } catch (error) {
      console.error('❌ Failed to load bonus config:', error);
      setLoadError("Bonus sozlamalarini yuklab bo'lmadi");
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  if (loadError) {
    return (
      <div className="max-w-4xl">
        <div className="a-card" style={{ padding: 24, textAlign: 'center' }}>
          <p role="alert" style={{ color: 'var(--danger)', marginBottom: 12 }}>
            {loadError}. Saqlash mumkin emas — avval qayta yuklang.
          </p>
          <button type="button" className="a-btn" onClick={load}>Qayta yuklash</button>
        </div>
      </div>
    );
  }

  if (!draft) {
    return (
      <div className="max-w-4xl">
        <div className="a-card" style={{ padding: 24, textAlign: 'center' }}>
          <p className="a-muted">Bonus sozlamalari yuklanmoqda...</p>
        </div>
      </div>
    );
  }

  const parsed = Object.fromEntries(FIELDS.map(f => [f.key, parsePercent(draft[f.key])]));
  const valid = FIELDS.every(f => parsed[f.key].error === undefined);
  const changed = valid && FIELDS.some(f => parsed[f.key].value !== saved[f.key]);
  const dirty = FIELDS.some(f => draft[f.key] !== String(saved[f.key]));
  // examples follow the form while the field is valid, otherwise the saved value
  const shown = (key) => (parsed[key].error === undefined ? parsed[key].value : saved[key]);

  const save = async () => {
    if (!valid || !changed || saving) return;
    const next = { purchaseBonus: parsed.purchaseBonus.value, referralCommission: parsed.referralCommission.value };
    setSaving(true);
    try {
      const result = await settingsAPI.updateBonusConfig(next);
      const stored = {
        purchaseBonus: Number(result?.purchaseBonus ?? next.purchaseBonus),
        referralCommission: Number(result?.referralCommission ?? next.referralCommission)
      };
      setSaved(stored);
      setDraft(toDraft(stored));
      saveToLocalStorage('bonusConfig', stored);
      toast.success('Bonus sozlamalari saqlandi');
    } catch (error) {
      console.error('❌ Failed to save bonus config:', error);
      toast.error(`Sozlamalar saqlanmadi: ${ERROR_TEXT[error?.code] || 'server xatosi'}. Avvalgi qiymatlar amal qiladi`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-4xl">
      <div className="a-card">
        <div className="a-card-h">
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Gift className="w-5 h-5" style={{ color: 'var(--accent)' }} />
            Bonus va mukofotlar sozlamalari
          </h3>
        </div>

        <form className="grid gap-6" style={{ padding: 24 }} noValidate onSubmit={(e) => { e.preventDefault(); save(); }}>
          {FIELDS.map(f => {
            const p = parsed[f.key];
            const id = `bonus-${f.key}`;
            const isCommission = f.key === 'referralCommission';
            return (
              <div key={f.key} style={{ padding: 20, background: 'var(--surface-2)', borderRadius: 'var(--a-r)', border: '1px solid var(--border)' }}>
                <label htmlFor={id} className="block text-lg mb-2" style={{ fontWeight: 700, color: 'var(--text)' }}>{f.title}</label>
                <p className="text-sm mb-4 a-muted">{f.hint}</p>
                <div className="flex items-center gap-3 flex-wrap">
                  <input
                    id={id}
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    value={draft[f.key]}
                    onChange={(e) => setDraft(d => ({ ...d, [f.key]: e.target.value }))}
                    aria-invalid={p.error !== undefined}
                    aria-describedby={`${id}-msg`}
                    className="a-input"
                    style={{ width: 128, fontSize: 18, fontWeight: 600, borderColor: p.error ? 'var(--danger)' : undefined }}
                  />
                  <span className="text-2xl" style={{ fontWeight: 700, color: 'var(--text)' }}>%</span>
                  <span className="text-sm a-muted" data-saved={f.key}>Saqlangan: {saved[f.key]}%</span>
                </div>
                <p id={`${id}-msg`} data-msg={f.key} className="text-sm mt-2" role={p.error ? 'alert' : undefined}
                  style={{ color: p.error ? 'var(--danger)' : 'var(--warn)', minHeight: 20, margin: '8px 0 0' }}>
                  {p.error || (p.value === 0 ? f.off : '')}
                </p>
                <div className="mt-2" style={{ padding: 12, background: 'var(--surface)', borderRadius: 'var(--a-r-sm)', border: '1px solid var(--border)' }}>
                  <p className="text-sm a-muted" style={{ margin: 0 }}>
                    <strong>Misol:</strong> 100 000 so'mlik {isCommission ? 'buyurtmada taklif qilgan shaxs' : 'xarid uchun'}{' '}
                    <span style={{ fontWeight: 700, color: isCommission ? 'var(--info)' : 'var(--ok)' }}>
                      {fmt(100000 * shown(f.key) / 100)} {isCommission ? "so'm" : 'ball'}
                    </span>{' '}
                    {isCommission ? 'oladi' : 'bonus'}
                  </p>
                </div>
              </div>
            );
          })}

          <div className="flex items-center gap-3 flex-wrap">
            <button type="submit" className="a-btn a-btn-primary" disabled={!valid || !changed || saving}>
              {saving ? 'Saqlanmoqda...' : 'Saqlash'}
            </button>
            <button type="button" className="a-btn" disabled={!dirty || saving} onClick={() => setDraft(toDraft(saved))}>
              Bekor qilish
            </button>
            <span className="text-sm a-muted" aria-live="polite" data-state>
              {dirty
                ? "Saqlanmagan o'zgarishlar bor — «Saqlash» bosilmaguncha avvalgi qiymatlar amal qiladi"
                : "O'zgarishlar yo'q"}
            </span>
          </div>

          <div style={{ padding: 20, background: 'var(--surface-2)', borderRadius: 'var(--a-r)', border: '1px solid var(--border)' }}>
            <h4 className="text-base mb-3" style={{ fontWeight: 700, color: 'var(--text)' }}>ℹ️ Qanday ishlaydi</h4>
            <ul className="text-sm space-y-2 a-muted">
              <li><strong>Taklif komissiyasi:</strong> taklif qilingan foydalanuvchining birinchi buyurtmasi tasdiqlanganda taklif qilgan shaxs buyurtma summasining saqlangan foizini oladi.</li>
              <li><strong>Xarid bonusi:</strong> to'lov tasdiqlanganda xaridor xarid summasining saqlangan foizini bonus ball sifatida oladi.</li>
              <li><strong>0%</strong> — tegishli bonus o'chirilgan, hech narsa hisoblanmaydi.</li>
              <li>Yangi foizlar «Saqlash» bosilgandan keyingi to'lovlarga ta'sir qiladi; avval hisoblangan bonuslar o'zgarmaydi.</li>
            </ul>
          </div>
        </form>
      </div>
    </div>
  );
};

export default BonusSettingsSection;
