import { useContext } from 'react';
import { marked } from 'marked';
import { Download, Plus } from 'lucide-react';
import { AdminContext } from '../../../context/AdminContext';
import { useToast } from '../../../context/ToastContext';
import { useConfirm } from '../../../context/ConfirmContext';
import { exportProducts } from '../../../utils/export';
import ProductForm from './products/ProductForm';
import ProductTable from './products/ProductTable';
import { useProductForm } from './products/useProductForm';
import { useProductNotifications } from './products/useProductNotifications';

// Configure marked for proper line breaks
marked.setOptions({
  breaks: true,
  gfm: true
});

const ProductsSection = () => {
  const { products, categories, users, orders, addProduct, updateProduct, deleteProduct, toggleProductVisibility } = useContext(AdminContext);
  const toast = useToast();
  const confirm = useConfirm();
  const handleNotifyNewProduct = useProductNotifications(users);

  // The change is saved; only its «Audit tarixi» entry could not be written.
  // Said separately so the admin does not repeat the action.
  const auditFailed = (done) => () => toast.warning(`${done}, lekin «Audit tarixi» yozuvi tasdiqlanmadi. Amalni takrorlamang.`);

  const form = useProductForm({ products, orders, addProduct, updateProduct, confirm, toast, auditFailed });

  const handleDelete = async (productId) => {
    const confirmed = await confirm({
      title: 'Mahsulotni o\'chirish',
      message: 'Ushbu mahsulotni o\'chirishga ishonchingiz komilmi? Bu amalni ortga qaytarib bo\'lmaydi.',
      type: 'danger',
      confirmText: 'O\'chirish',
      cancelText: 'Bekor qilish'
    });
    if (confirmed) {
      try {
        await deleteProduct(productId, { onAuditFailed: auditFailed('Mahsulot o\'chirildi') });
        toast.success('Mahsulot muvaffaqiyatli o\'chirildi');
      } catch (error) {
        console.error('❌ Failed to delete product:', error);
        toast.error('Mahsulotni o\'chirishda xatolik. Qayta urinib ko\'ring.');
      }
    }
  };

  const handleToggleVisibility = async (product) => {
    const newVisibility = product.visible === false ? true : false;
    try {
      await toggleProductVisibility(product.id, newVisibility, { onAuditFailed: auditFailed(newVisibility ? 'Mahsulot ko\'rsatildi' : 'Mahsulot yashirildi') });
      toast.success(newVisibility ? 'Mahsulot ko\'rsatildi' : 'Mahsulot yashirildi');
    } catch (error) {
      console.error('❌ Failed to toggle product visibility:', error);
      toast.error('Ko\'rinishni o\'zgartirishda xatolik');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Actions */}
      <div className="flex items-center justify-between">
        <div>
          <h3 style={{ fontSize: 17, fontWeight: 650, letterSpacing: '-.01em', color: 'var(--text)', margin: 0 }}>Mahsulotlarni boshqarish</h3>
          <p className="a-muted" style={{ margin: '2px 0 0', fontSize: 13 }}>Katalogda {products.length} ta mahsulot</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => exportProducts(products, { format: 'xlsx' })}
            className="a-btn"
            title="Excel uchun: har bir variant alohida qatorda; SKU va shtrix-kod matn, narx va qoldiq son sifatida"
          >
            <Download className="w-4 h-4" />
            Excel (.xlsx)
          </button>
          <button
            onClick={() => exportProducts(products, { format: 'csv' })}
            className="a-btn"
            title="Boshqa tizimlarga import qilish uchun (UTF-8, vergul bilan)"
          >
            CSV (import)
          </button>
          <button
            onClick={form.openNewForm}
            className="a-btn a-btn-primary"
          >
            <Plus className="w-5 h-5" />
            Mahsulot qo'shish
          </button>
        </div>
      </div>

      {form.showForm && <ProductForm categories={categories} form={form} />}

      <ProductTable
        products={products}
        categories={categories}
        onToggleVisibility={handleToggleVisibility}
        onNotifyNewProduct={handleNotifyNewProduct}
        onEdit={async (product) => { if (await form.settleUnsavedChanges()) form.startEdit(product); }}
        onDuplicate={form.handleDuplicate}
        onDelete={handleDelete}
      />
    </div>
  );
};

export default ProductsSection;
