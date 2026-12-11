export default function AdminLoginForm({ email, password, onEmailChange, onPasswordChange, onSubmit, error }) {
  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-lg shadow-lg p-6">
        <div className="text-center mb-6">
          <div className="text-4xl mb-2">🔐</div>
          <h2 className="text-2xl font-bold text-gray-800">Admin panelga kirish</h2>
          <p className="text-gray-600 text-sm mt-2">
            Administrator email va parolini kiriting
          </p>
        </div>

        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-gray-700 mb-2">
              Email
            </label>
            <input
              type="email"
              id="email"
              value={email}
              onChange={(e) => onEmailChange(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-accent focus:border-accent"
              placeholder="admin@ailem.uz"
              required
              autoComplete="email"
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-sm font-medium text-gray-700 mb-2">
              Parol
            </label>
            <input
              type="password"
              id="password"
              value={password}
              onChange={(e) => onPasswordChange(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-accent focus:border-accent"
              placeholder="Parolingizni kiriting"
              required
              autoComplete="current-password"
            />
          </div>

          {error && (
            <div className="text-red-600 text-sm text-center bg-red-50 p-2 rounded">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={!email || !password}
            className="w-full bg-primary hover:bg-gray-800 disabled:bg-gray-400 text-white font-semibold py-2 px-4 rounded-lg transition-colors"
          >
            Kirish
          </button>
        </form>

        <div className="mt-6 text-center">
          <div className="text-xs text-gray-500">
            Xavfsiz kirish (Supabase Auth)
          </div>
          {process.env.NODE_ENV === 'development' && (
            <div className="mt-2 p-2 bg-red-50 border border-blue-200 rounded text-xs text-blue-700">
              <strong>ℹ️ Setup Required:</strong><br />
              1. Run add-admin-auth.sql in Supabase<br />
              2. Create admin user in Supabase Dashboard<br />
              3. Login with admin credentials
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
