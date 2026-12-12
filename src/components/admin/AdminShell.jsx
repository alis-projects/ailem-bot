import { useEffect, useState } from 'react';
import { Bell, Menu, RotateCw, X } from 'lucide-react';
import { loadFromLocalStorage, saveToLocalStorage } from '../../utils/helpers';
import adminSections from './adminSections';

export default function AdminShell({
  section, stats, onNavigate, onLogout, onRefresh, refreshing,
  catalogError, adminLoadError, adminLoading, onReloadAdminData, children, overlay
}) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  // Admin theme: null = follow OS (prefers-color-scheme); 'light'/'dark' = explicit override
  const [theme, setTheme] = useState(null);
  useEffect(() => {
    const saved = loadFromLocalStorage('admin_theme', null);
    if (saved === 'light' || saved === 'dark') setTheme(saved);
  }, []);
  const toggleTheme = () => {
    setTheme(prev => {
      const current = prev || (typeof window !== 'undefined'
        && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
      const next = current === 'dark' ? 'light' : 'dark';
      saveToLocalStorage('admin_theme', next);
      return next;
    });
  };

  const description = typeof section.description === 'function' ? section.description(stats) : section.description;

  return (
    <div className="admin-ui flex h-screen" data-theme={theme || undefined}>
      {/* Sidebar */}
      <div
        className={`${sidebarCollapsed ? 'w-16' : 'w-60'} transition-all duration-300 flex flex-col`}
        style={{ background: 'var(--sidebar)', borderRight: '1px solid var(--border)' }}
      >
        {/* Sidebar Header */}
        <div className="p-3.5" style={{ borderBottom: '1px solid var(--border)' }}>
          <div className="flex items-center justify-between">
            {!sidebarCollapsed && (
              <div className="flex items-center gap-2.5">
                <div style={{ width: 27, height: 27, borderRadius: 7, background: 'var(--accent)', display: 'grid', placeItems: 'center', color: '#fff', fontWeight: 800, fontSize: 15 }}>a</div>
                <div>
                  <h1 className="font-bold" style={{ fontSize: 15, color: 'var(--text)', letterSpacing: '-.01em', lineHeight: 1.1, margin: 0 }}>Ailem</h1>
                  <p style={{ fontSize: 11, color: 'var(--text-3)', margin: '-1px 0 0' }}>Admin panel</p>
                </div>
              </div>
            )}
            <button onClick={() => setSidebarCollapsed(!sidebarCollapsed)} className="a-btn" style={{ padding: 6 }} aria-label="Menyuni yig'ish">
              {sidebarCollapsed ? <Menu className="w-4 h-4" /> : <X className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 p-2 space-y-0.5" style={{ overflowY: 'auto' }}>
          {adminSections.filter(item => !item.hiddenInMenu).map(({ id, label, Icon, badge, count }) => {
            const isActive = section.id === id;
            const badgeValue = badge ? stats[badge] : null;
            const countValue = count ? stats[count] : null;

            return (
              <button
                key={id}
                onClick={() => onNavigate(id)}
                className={`a-nav ${isActive ? 'a-nav-active' : ''}`}
                title={sidebarCollapsed ? label : undefined}
              >
                <Icon style={{ width: 17, height: 17, flex: 'none' }} />
                {!sidebarCollapsed && (
                  <>
                    <span className="flex-1 text-left">{label}</span>
                    {badgeValue && (
                      <span className="a-count" style={{ color: '#fff', background: 'var(--accent)', borderColor: 'var(--accent)' }}>
                        {badgeValue}
                      </span>
                    )}
                    {countValue && !badgeValue && (
                      <span className="a-count">{countValue}</span>
                    )}
                  </>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Header */}
        <header className="px-6" style={{ height: 58, borderBottom: '1px solid var(--border)', background: 'var(--surface)', display: 'flex', alignItems: 'center', flex: 'none' }}>
          <div className="flex-1 flex items-center justify-between">
            <div>
              <h2 className="font-semibold" style={{ fontSize: 15, color: 'var(--text)', letterSpacing: '-.01em', margin: 0 }}>
                {section.label}
              </h2>
              <p style={{ fontSize: 12, color: 'var(--text-3)', margin: 0 }}>
                {description}
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <button type="button" onClick={onRefresh} disabled={refreshing} className="a-btn" style={{ padding: 8 }} title="Ma'lumotlarni yangilash" aria-label="Ma'lumotlarni yangilash">
                <RotateCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
              </button>
              <button onClick={toggleTheme} className="a-btn" style={{ padding: 8 }} title="Yorug'/qorong'i mavzu" aria-label="Mavzuni almashtirish">
                <svg viewBox="0 0 24 24" style={{ width: 16, height: 16, stroke: 'currentColor', fill: 'none', strokeWidth: 1.7 }}><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>
              </button>
              <button className="a-btn" style={{ padding: 8, position: 'relative' }} aria-label="Bildirishnomalar">
                <Bell className="w-4 h-4" />
                <span style={{ position: 'absolute', top: 7, right: 8, width: 6, height: 6, borderRadius: '50%', background: 'var(--accent)', border: '1.5px solid var(--surface)' }}></span>
              </button>
              <div className="flex items-center gap-2.5" style={{ paddingLeft: 4 }}>
                <div className="text-right">
                  <p style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text)', margin: 0, lineHeight: 1.15 }}>Admin</p>
                  <p style={{ fontSize: 11, color: 'var(--text-3)', margin: 0 }}>Administrator</p>
                </div>
                <div style={{ width: 30, height: 30, borderRadius: '50%', background: 'linear-gradient(135deg,var(--accent),#ff8a3d)', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 700 }}>A</div>
                <button onClick={onLogout} className="a-btn" style={{ marginLeft: 4 }} title="Admin paneldan chiqish">
                  Chiqish
                </button>
              </div>
            </div>
          </div>
        </header>

        {/* Content Area */}
        {refreshing && (
          <p role="status" className="px-6 py-2 text-sm" style={{ color: 'var(--text-3)' }}>
            Ma&apos;lumotlar yuklanmoqda…
          </p>
        )}
        <main className="flex-1 overflow-auto p-6" aria-busy={Boolean(refreshing)}>
          {catalogError && (
            <div role="alert" className="a-card" style={{ padding: 12, marginBottom: 12, borderLeft: '4px solid var(--danger)' }}>
              Katalog yuklanmadi. Ma&apos;lumotlarni yangilash orqali qayta urinib ko&apos;ring.
            </div>
          )}
          {adminLoadError && (
            <div role="alert" className="a-card flex items-center justify-between gap-3" style={{ padding: 12, marginBottom: 12, borderLeft: '4px solid var(--danger)' }}>
              <span style={{ color: 'var(--text)' }}>
                {adminLoadError.includes('orders') && adminLoadError.includes('users') ? 'Buyurtmalar va mijozlar'
                  : adminLoadError.includes('orders') ? 'Buyurtmalar' : 'Mijozlar'} yuklanmadi — ko'rsatkichlar va ro'yxatlar to'liq emas.
              </span>
              <button className="a-btn a-btn-primary" onClick={onReloadAdminData} disabled={adminLoading}>Qayta yuklash</button>
            </div>
          )}
          {children}
        </main>
      </div>

      {overlay}
    </div>
  );
}
