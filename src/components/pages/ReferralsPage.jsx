import { useContext, useState, useEffect, useCallback } from 'react';
import { Users, Copy, Share2, Gift, UserPlus, Award, Link as LinkIcon, LogIn, RotateCw } from 'lucide-react';
import { UserContext } from '../../context/UserContext';
import { copyToClipboard } from '../../utils/helpers';
import { generateReferralLink, shareReferralLink } from '../../utils/referralSharing';
import { useToast } from '../../context/ToastContext';

const ReferralsPage = ({ hideHeader = false, onNavigate }) => {
  const { user } = useContext(UserContext);
  const toast = useToast();

  // The referral commission rate the server applies to new orders
  // (/api/referral-rate). No made-up number: while loading or after an
  // error no percentage is shown; 0 means the commission is switched off.
  const [rate, setRate] = useState({ status: 'loading', value: null });
  const isGuest = !user || user.isGuest;

  const loadRate = useCallback(async () => {
    setRate({ status: 'loading', value: null });
    try {
      const res = await fetch('/api/referral-rate', { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      const value = Number(data?.rate);
      if (!res.ok || data?.rate === null || data?.rate === undefined || !Number.isFinite(value)) throw new Error(`HTTP ${res.status}`);
      setRate({ status: 'ok', value });
    } catch (err) {
      console.error('Referral rate not loaded:', err);
      setRate({ status: 'error', value: null });
    }
  }, []);

  useEffect(() => {
    if (!isGuest) loadRate();
  }, [isGuest, loadRate]);

  // Guest users cannot access referrals
  if (user?.isGuest) {
    return (
      <div className={hideHeader ? 'pt-16' : 'pb-20 pt-16 bg-gray-50 min-h-screen'}>
        <div className="flex flex-col items-center justify-center min-h-[60vh] p-6 text-center">
          <Users className="w-16 h-16 text-gray-300 mb-4" />
          <h2 className="text-xl font-bold text-gray-800 mb-2">Referral dasturi</h2>
          <p className="text-gray-500 mb-6">
            Do'stlaringizni taklif qiling va bonus ball oling. Tizimga kiring va referral kodingizni oling.
          </p>
          <button
            onClick={() => onNavigate && onNavigate('login', { returnTo: 'referrals' })}
            className="flex items-center gap-2 bg-accent text-white px-6 py-3 rounded-lg font-semibold hover:bg-red-700 transition-colors"
          >
            <LogIn className="w-5 h-5" />
            Kirish
          </button>
        </div>
      </div>
    );
  }

  const referralLink = generateReferralLink(user.referralCode);
  const rateOn = rate.status === 'ok' && rate.value > 0;
  const rateOff = rate.status === 'ok' && rate.value === 0;
  const pct = rateOn ? `${formatRate(rate.value)}%` : '';

  const handleCopyLink = async () => {
    const success = await copyToClipboard(referralLink);
    if (success) {
      toast.success('Referral link nusxalandi!');
    }
  };

  const handleShareLink = () => {
    shareReferralLink(user.referralCode, null, user.name);
  };

  return (
    <div className={hideHeader ? 'pt-16' : 'pb-20 pt-16 bg-gray-50 min-h-screen'}>
      {/* Header */}
      <div className="bg-gradient-to-r from-accent to-red-700 text-white p-6">
        <div className="text-center mb-6">
          <Users className="w-16 h-16 mx-auto mb-3" />
          <h2 className="text-2xl font-bold mb-2">Taklif qiling va daromad oling</h2>
          <p className="text-sm opacity-90">
            Do'stlaringizni taklif qiling va bonus ball ishlang!
          </p>
        </div>

        {/* Total Referrals */}
        <div className="bg-white/10 backdrop-blur-sm rounded-lg p-6 text-center">
          <p className="text-sm opacity-90 mb-2">Jami takliflar</p>
          <p className="text-5xl font-bold">{user.referrals}</p>
          <div className="text-sm opacity-90 mt-2" data-referral-rate={rate.status === 'ok' ? rate.value : rate.status} aria-live="polite">
            {rate.status === 'loading' && <p>Komissiya foizi yuklanmoqda...</p>}
            {rateOn && <p>Har bir taklif qilingan do'stingizning birinchi xarididan {pct} komissiya olasiz!</p>}
            {rateOff && <p>Taklif komissiyasi hozircha o'chirilgan: do'stlaringiz xaridlari uchun komissiya hisoblanmaydi.</p>}
            {rate.status === 'error' && (
              <div role="alert">
                <p>Komissiya foizini yuklab bo'lmadi.</p>
                <button
                  type="button"
                  onClick={loadRate}
                  className="mt-2 inline-flex items-center gap-1 bg-white/20 hover:bg-white/30 px-3 py-1.5 rounded-lg font-semibold"
                >
                  <RotateCw className="w-4 h-4" />
                  Qayta urinish
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="p-4 space-y-6">
        {/* Referral Link */}
        <div className="bg-white rounded-lg shadow-md p-6">
          <h3 className="text-lg font-semibold mb-4 text-center">Sizning referral havolangiz</h3>

          <div className="bg-gradient-to-r from-primary to-gray-700 text-white rounded-lg p-6 mb-4">
            <div className="flex items-center justify-center mb-4">
              <LinkIcon className="w-12 h-12" />
            </div>
            <p className="text-center text-sm font-mono break-all px-2 py-3 bg-white/10 rounded-lg backdrop-blur-sm">
              {referralLink}
            </p>
            <p className="text-center text-xs opacity-75 mt-3">
              Do'stlaringizga ulashing va mukofot ishlang!
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={handleCopyLink}
              className="flex items-center justify-center gap-2 bg-gray-100 text-gray-800 py-3 rounded-lg font-semibold hover:bg-gray-200 transition-colors"
            >
              <Copy className="w-5 h-5" />
              Nusxalash
            </button>
            <button
              onClick={handleShareLink}
              className="flex items-center justify-center gap-2 bg-accent text-white py-3 rounded-lg font-semibold hover:bg-red-700 transition-colors"
            >
              <Share2 className="w-5 h-5" />
              Ulashish
            </button>
          </div>
        </div>

        {/* How It Works */}
        <div className="bg-white rounded-lg shadow-md p-6">
          <h3 className="text-lg font-semibold mb-4">Qanday ishlaydi?</h3>

          <div className="space-y-4">
            <Step
              icon={Share2}
              title="Kodingizni ulashing"
              description="Noyob referral kodingizni do'st va oila a'zolaringizga yuboring"
              color="bg-accent"
            />
            <Step
              icon={Gift}
              title="Do'stingiz xarid qiladi"
              description="Do'stingiz havolangiz orqali ro'yxatdan o'tib, xarid qiladi"
              color="bg-warning"
            />
            <Step
              icon={Award}
              title="Siz komissiya olasiz"
              description={rateOn
                ? `Do'stingiz birinchi xaridida mahsulotlar uchun pul bilan to'lagan summadan ${pct} komissiya olasiz`
                : rateOff
                  ? "Taklif komissiyasi hozircha o'chirilgan"
                  : "Komissiya foizi hozir ko'rsatilmaydi"}
              color="bg-success"
            />
          </div>
        </div>

        {/* Benefits */}
        <div className="bg-white rounded-lg shadow-md p-6">
          <h3 className="text-lg font-semibold mb-4">Referral imtiyozlari</h3>

          <div className="space-y-3">
            <Benefit
              icon={UserPlus}
              text="Cheksiz takliflar — qancha ko'p ulashsangiz, shuncha ko'p ishlaysiz!"
            />
            {rateOn && (
              <Benefit
                icon={Award}
                text={`Har bir taklif qilingan do'stingizning birinchi xarididan ${pct} komissiya`}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

// 3 → "3", 2.5 → "2,5"
const formatRate = (r) => (Number.isInteger(r) ? String(r) : String(Number(r.toFixed(2))).replace('.', ','));

const Step = ({ icon: Icon, title, description, color }) => {
  return (
    <div className="flex gap-4">
      <div className={`${color} text-white w-12 h-12 rounded-full flex items-center justify-center flex-shrink-0`}>
        <Icon className="w-6 h-6" />
      </div>
      <div>
        <h4 className="font-semibold text-gray-800 mb-1">{title}</h4>
        <p className="text-sm text-gray-600">{description}</p>
      </div>
    </div>
  );
};

const Benefit = ({ icon: Icon, text }) => {
  return (
    <div className="flex items-start gap-3">
      <Icon className="w-5 h-5 text-accent flex-shrink-0 mt-0.5" />
      <p className="text-sm text-gray-700">{text}</p>
    </div>
  );
};

export default ReferralsPage;
