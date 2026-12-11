import AdminProviders from '../../src/components/admin/AdminProviders';

export default function AdminLayout({ children }) {
  return <AdminProviders><div>{children}</div></AdminProviders>;
}
