import { useContext, useEffect } from 'react';
import { UserContext } from '../../context/UserContext';

const UNAVAILABLE = "Telegram orqali kirish vaqtincha ishlamayapti. Mehmon sifatida davom etishingiz mumkin.";
// Set by the server (src/lib/telegramWebLogin.js)
const ERRORS = new Map([
  ['cancelled', "Kirish bekor qilindi."],
  ['expired', "Kirish muddati tugadi. Qayta urinib ko'ring."],
  ['failed', "Telegram orqali kirib bo'lmadi. Qayta urinib ko'ring."],
  ['unavailable', UNAVAILABLE],
  ['busy', "Urinishlar ko'payib ketdi. Birozdan keyin qayta urinib ko'ring."]
]);

const LoginPage = ({ onNavigate, returnTo, error, telegramReady }) => {
  const { justSignedIn } = useContext(UserContext);

  // The browser delivered Telegram's answer twice: the first one has signed the
  // customer in, the second was refused and led here.
  const finished = Boolean(error && justSignedIn);
  useEffect(() => {
    if (finished) onNavigate(returnTo);
  }, [finished, onNavigate, returnTo]);

  const message = telegramReady ? ERRORS.get(error) : UNAVAILABLE;

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-lg p-8 max-w-sm w-full text-center">
        {/* Logo */}
        <img src="/logo.svg" alt="Ailem" className="h-20 w-auto mx-auto mb-2" />
        <p className="text-gray-500 text-sm mb-8">Uy tekstillari do'koni</p>

        {/* Login heading */}
        <h2 className="text-xl font-semibold text-gray-800 mb-2">Tizimga kirish</h2>
        <p className="text-gray-500 text-sm mb-6">
          Telegram orqali kiring va bonus ball to'plang, buyurtmalar tarixini ko'ring
        </p>

        {message && !finished && (
          <p role="alert" className="text-error text-sm mb-4">{message}</p>
        )}

        {/* A plain link: the server answers with a redirect to Telegram */}
        {telegramReady && (
          <a
            href={`/api/auth/telegram/start?${new URLSearchParams({ returnTo })}`}
            className="block w-full py-3 bg-accent text-white rounded-xl font-semibold hover:bg-red-700 transition-colors"
          >
            Telegram orqali kirish
          </a>
        )}

        {/* Divider */}
        <div className="flex items-center gap-3 my-6">
          <div className="flex-1 h-px bg-gray-200" />
          <span className="text-gray-400 text-sm">yoki</span>
          <div className="flex-1 h-px bg-gray-200" />
        </div>

        {/* Continue as guest */}
        <button
          onClick={() => onNavigate(returnTo)}
          className="w-full py-3 border border-gray-300 rounded-lg text-gray-700 font-semibold hover:bg-gray-50 transition-colors"
        >
          Mehmon sifatida davom etish
        </button>
      </div>
    </div>
  );
};

export default LoginPage;
