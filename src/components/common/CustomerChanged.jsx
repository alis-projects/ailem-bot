// Instead of the customer's own data when the browser's session already belongs
// to somebody else (sign-in in another tab)
const CustomerChanged = ({ onNavigate }) => (
  <div role="alert" className="bg-white rounded-xl p-12 text-center">
    <p className="text-gray-800 mb-4">Hisob almashgan. Qaytadan kiring</p>
    <button onClick={() => onNavigate('login')} className="text-accent font-semibold hover:underline">
      Telegram orqali kirish
    </button>
  </div>
);

export default CustomerChanged;
