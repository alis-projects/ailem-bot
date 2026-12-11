import { useEffect, useMemo, useState } from 'react';
import { Copy, Edit, Eye, EyeOff, Search, Send, Trash2 } from 'lucide-react';
import { uzumClicksAPI } from '../../../../services/api';
import { formatPrice } from '../../../../utils/helpers';
import { getTotalVariantStock } from '../../../../utils/variants';

export default function ProductTable({
  products, categories, onToggleVisibility, onNotifyNewProduct, onEdit, onDuplicate, onDelete
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [stockFilter, setStockFilter] = useState('');
  const [uzumStats, setUzumStats] = useState({});

  // Load UZUM click stats
  useEffect(() => {
    uzumClicksAPI.getStats().then(setUzumStats).catch(() => {});
  }, []);

  // Filtered products based on search and filters
  const filteredProducts = useMemo(() => {
    if (!products || !Array.isArray(products)) {
      return [];
    }
    return products.filter(product => {
      const matchesSearch = !searchQuery ||
        product.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        product.description?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        product.tags?.some(tag => tag.toLowerCase().includes(searchQuery.toLowerCase()));

      const matchesCategory = !categoryFilter || product.category === categoryFilter;

      let matchesStock = true;
      if (stockFilter) {
        const stock = product.variants && product.variants.length > 0
          ? getTotalVariantStock(product.variants)
          : (product.stock || 0);

        switch (stockFilter) {
          case 'in_stock':
            matchesStock = stock > 10;
            break;
          case 'low_stock':
            matchesStock = stock > 0 && stock <= 10;
            break;
          case 'out_of_stock':
            matchesStock = stock === 0;
            break;
          default:
            matchesStock = true;
        }
      }

      return matchesSearch && matchesCategory && matchesStock;
    });
  }, [products, searchQuery, categoryFilter, stockFilter]);

  return (
    <>
      {/* Search and Filters */}
      <div className="a-card" style={{ padding: 16, marginBottom: 16 }}>
        <div className="flex flex-wrap gap-4 items-center">
          <div className="flex-1 min-w-[200px]">
            <div className="relative">
              <Search className="a-faint absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4" />
              <input
                type="text"
                placeholder="Mahsulot qidirish..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="a-input"
                style={{ paddingLeft: 40 }}
              />
            </div>
          </div>

          <div className="min-w-[150px]">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="a-input"
            >
              <option value="">Barcha kategoriyalar</option>
              {categories?.map(cat => (
                <option key={cat.id} value={cat.name}>{cat.name}</option>
              ))}
            </select>
          </div>

          <div className="min-w-[150px]">
            <select
              value={stockFilter}
              onChange={(e) => setStockFilter(e.target.value)}
              className="a-input"
            >
              <option value="">Ombor holati</option>
              <option value="in_stock">Mavjud (10+)</option>
              <option value="low_stock">Kam qolgan (1-10)</option>
              <option value="out_of_stock">Tugagan</option>
            </select>
          </div>

          {(searchQuery || categoryFilter || stockFilter) && (
            <button
              onClick={() => {
                setSearchQuery('');
                setCategoryFilter('');
                setStockFilter('');
              }}
              className="a-btn"
            >
              Tozalash
            </button>
          )}
        </div>

        <div className="a-muted mt-3 text-sm">
          {filteredProducts.length} ta mahsulot topildi
          {filteredProducts.length !== products.length && ` (jami: ${products.length})`}
        </div>
      </div>

      {/* Products Table */}
      <div className="a-card" style={{ padding: 0 }}>
        <div className="overflow-x-auto">
          <table className="a-table">
            <thead>
              <tr>
                <th>Mahsulot</th>
                <th>Kategoriya</th>
                <th>Narxi</th>
                <th>Ombor</th>
                <th>Holat</th>
                <th>UZUM</th>
                <th>Amallar</th>
              </tr>
            </thead>
            <tbody>
              {filteredProducts.map((product) => (
                <tr key={product.id}>
                  <td>
                    <div className="flex items-center">
                      <img
                        src={product.image}
                        alt={product.name}
                        className="w-12 h-12 object-cover rounded-lg mr-4"
                      />
                      <div>
                        <div className="text-sm font-medium" style={{ color: 'var(--text)' }}>{product.name}</div>
                        <div className="a-faint text-sm">{product.description?.substring(0, 50)}...</div>
                      </div>
                    </div>
                  </td>
                  <td className="text-sm" style={{ color: 'var(--text)' }}>{product.category}</td>
                  <td>
                    <div className="a-num text-sm font-medium" style={{ color: 'var(--text)' }}>{formatPrice(product.price)}</div>
                    {product.originalPrice && (
                      <div className="a-faint a-num text-sm line-through">{formatPrice(product.originalPrice)}</div>
                    )}
                  </td>
                  <td>
                    {(() => {
                      const displayStock = product.variants && product.variants.length > 0
                        ? getTotalVariantStock(product.variants)
                        : (product.stock || 0);

                      return (
                        <span className={`a-pill ${
                          displayStock > 10 ? 'a-pill-ok' :
                          displayStock > 0 ? 'a-pill-warn' :
                          'a-pill-danger'
                        }`}>
                          {displayStock} dona
                        </span>
                      );
                    })()}
                  </td>
                  <td>
                    {/* «Holat»: is the product shown to customers (stock is in «Ombor») */}
                    <span className={`a-pill ${product.visible === false ? 'a-pill-danger' : 'a-pill-ok'}`}>
                      {product.visible === false ? 'Yashirin' : 'Ko‘rinadi'}
                    </span>
                  </td>
                  <td className="text-sm">
                    {product.uzumUrl ? (
                      <span className="a-pill" style={{ color: '#7B68EE', background: 'rgba(123,104,238,.14)' }}>
                        {uzumStats[product.id]?.count || 0} klik
                      </span>
                    ) : (
                      <span className="a-faint">—</span>
                    )}
                  </td>
                  <td className="text-sm">
                    <div className="flex gap-2">
                      <button
                        onClick={() => onToggleVisibility(product)}
                        style={{ color: product.visible === false ? 'var(--text-3)' : 'var(--ok)' }}
                        title={product.visible === false ? 'Ko\'rsatish' : 'Yashirish'}
                      >
                        {product.visible === false ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                      <button
                        onClick={() => onNotifyNewProduct(product, true)}
                        style={{ color: '#9F8FEE' }}
                        title="Test yuborish (faqat o'zim)"
                      >
                        <Send className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => onNotifyNewProduct(product)}
                        style={{ color: '#7B68EE' }}
                        title="Hammaga yuborish"
                      >
                        <Send className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => onEdit(product)}
                        style={{ color: 'var(--accent)' }}
                        title="Tahrirlash"
                      >
                        <Edit className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => onDuplicate(product)}
                        style={{ color: 'var(--info)' }}
                        title="Nusxalash"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => onDelete(product.id)}
                        style={{ color: 'var(--danger)' }}
                        title="O'chirish"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
