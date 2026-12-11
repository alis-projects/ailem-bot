import { Download, FileDown } from 'lucide-react';
import { exportOrders, exportOrderItems } from '../../../../utils/export';

export default function OrderExportMenu({ filteredOrders, statusFilter }) {
  return (
    <div className="relative group">
      <button className="a-btn" title="Ko'rsatilgan (filtrlangan) buyurtmalar yuklanadi">
        <Download className="w-4 h-4" />
        Yuklab olish
      </button>
      <div className="a-card absolute right-0 mt-1 w-64 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all z-10" style={{ overflow: 'hidden' }}>
        <button
          onClick={() => exportOrders(filteredOrders, { filename: `buyurtmalar_${statusFilter}`, format: 'xlsx' })}
          className="w-full px-4 py-2 text-left text-sm flex items-center gap-2 hover:bg-[var(--surface-2)]"
          style={{ color: 'var(--text)' }}
          title="Excel uchun: telefon, ID va manzil matn sifatida, summalar son sifatida"
        >
          <FileDown className="w-4 h-4" />
          Buyurtmalar — Excel (.xlsx)
        </button>
        <button
          onClick={() => exportOrders(filteredOrders, { filename: `buyurtmalar_${statusFilter}`, format: 'csv' })}
          className="w-full px-4 py-2 text-left text-sm flex items-center gap-2 hover:bg-[var(--surface-2)]"
          style={{ color: 'var(--text)', borderTop: '1px solid var(--border)' }}
          title="Boshqa tizimlarga import qilish uchun (UTF-8, vergul bilan)"
        >
          <FileDown className="w-4 h-4" />
          Buyurtmalar — CSV (import)
        </button>
        <button
          onClick={() => exportOrderItems(filteredOrders, { filename: `buyurtma_pozitsiyalari_${statusFilter}`, format: 'xlsx' })}
          className="w-full px-4 py-2 text-left text-sm flex items-center gap-2 hover:bg-[var(--surface-2)]"
          style={{ color: 'var(--text)', borderTop: '1px solid var(--border)' }}
          title="Excel uchun: telefon, ID va manzil matn sifatida, summalar son sifatida"
        >
          <FileDown className="w-4 h-4" />
          Pozitsiyalar — Excel (.xlsx)
        </button>
        <button
          onClick={() => exportOrderItems(filteredOrders, { filename: `buyurtma_pozitsiyalari_${statusFilter}`, format: 'csv' })}
          className="w-full px-4 py-2 text-left text-sm flex items-center gap-2 hover:bg-[var(--surface-2)]"
          style={{ color: 'var(--text)', borderTop: '1px solid var(--border)' }}
          title="Boshqa tizimlarga import qilish uchun (UTF-8, vergul bilan)"
        >
          <FileDown className="w-4 h-4" />
          Pozitsiyalar — CSV (import)
        </button>
      </div>
    </div>
  );
}
