import { AdminDataProvider } from '../../src/context/AdminDataContext';
import { AdminProvider } from '../../src/context/AdminContext';

export default function AdminLayout({ children }) {
  return (
    <AdminDataProvider>
      <AdminProvider><div>{children}</div></AdminProvider>
    </AdminDataProvider>
  );
}
