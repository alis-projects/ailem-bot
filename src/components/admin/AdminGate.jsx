import { useContext, useState } from 'react';
import { AdminSessionContext } from '../../context/AdminSessionContext';
import { useToast } from '../../context/ToastContext';
import DesktopAdminPanel from '../pages/DesktopAdminPanel';
import AdminLoginForm from './AdminLoginForm';

export default function AdminGate() {
  const { admin, ready, verificationFailed, retryVerification, signingIn, error, signIn, signOut } = useContext(AdminSessionContext);
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const loading = !ready || signingIn;

  const handleLogin = (event) => {
    event.preventDefault();
    return signIn(email, password);
  };

  const handleLogout = async () => {
    if (await signOut()) {
      setEmail('');
      setPassword('');
    } else {
      toast.error("Hisobdan chiqib bo'lmadi. Qayta urinib ko'ring.");
    }
  };

  if (verificationFailed) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-lg shadow-lg p-8 text-center">
          <p role="alert" className="mb-4 text-red-600">Administrator huquqlarini tekshirib bo&apos;lmadi.</p>
          <div className="flex justify-center gap-3">
            <button type="button" onClick={retryVerification} className="bg-primary text-white font-semibold py-2 px-4 rounded-lg">
              Qayta urinish
            </button>
            <button type="button" onClick={handleLogout} className="border font-semibold py-2 px-4 rounded-lg">
              Chiqish
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Show loading spinner while checking session
  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
          <p className="text-gray-600">Kirish tekshirilmoqda...</p>
        </div>
      </div>
    );
  }

  if (admin) {
    return <DesktopAdminPanel onLogout={handleLogout} />;
  }

  return (
    <AdminLoginForm
      email={email}
      password={password}
      onEmailChange={setEmail}
      onPasswordChange={setPassword}
      onSubmit={handleLogin}
      error={error}
    />
  );
}
