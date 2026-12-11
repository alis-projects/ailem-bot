import { supabase } from '../../lib/supabase';

// ============================================
// WALK-IN CUSTOMERS API
// ============================================

export const walkInCustomersAPI = {
  // Get all walk-in customers
  async getAll() {
    const { data, error } = await supabase
      .from('walk_in_customers')
      .select('*')
      .order('updated_at', { ascending: false });

    if (error) throw error;
    return data || [];
  },

  // Update customer info
  async update(id, updates) {
    const dbUpdates = {};
    if (updates.name !== undefined) dbUpdates.name = updates.name;
    if (updates.phone !== undefined) dbUpdates.phone = updates.phone;
    if (updates.notes !== undefined) dbUpdates.notes = updates.notes;

    const { data, error } = await supabase
      .from('walk_in_customers')
      .update(dbUpdates)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new Error('Bu telefon raqami bilan boshqa mijoz mavjud');
      }
      throw error;
    }
    return data;
  },

  // Delete customer
  async delete(id) {
    const { error } = await supabase
      .from('walk_in_customers')
      .delete()
      .eq('id', id);

    if (error) throw error;
  }
};
