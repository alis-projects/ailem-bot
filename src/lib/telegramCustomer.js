function generateReferralCode(name) {
  const prefix = (name || 'user').replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase();
  const suffix = Math.random().toString(36).substring(2, 8).toUpperCase();
  return `${prefix}${suffix}`;
}

export async function saveTelegramCustomer(supabaseAdmin, { id, first_name, last_name, username, photo_url }) {
  const telegramId = id.toString();
  const fullName = `${first_name || ''} ${last_name || ''}`.trim();

  // Check if user exists
  const { data: existingUser } = await supabaseAdmin
    .from('users')
    .select('*')
    .eq('telegram_id', telegramId)
    .maybeSingle();

  let dbUser;

  if (existingUser) {
    const { data: updated, error: updateError } = await supabaseAdmin
      .from('users')
      .update({
        name: fullName || existingUser.name,
        username: username || existingUser.username,
        photo_url: photo_url || existingUser.photo_url,
      })
      .eq('id', existingUser.id)
      .select()
      .single();

    if (updateError) {
      console.error('Failed to update user:', updateError);
      dbUser = existingUser;
    } else {
      dbUser = updated;
    }
  } else {
    const { data: newUser, error: createError } = await supabaseAdmin
      .from('users')
      .insert([
        {
          telegram_id: telegramId,
          name: fullName || username || `User ${id}`,
          username: username || `user${id}`,
          photo_url: photo_url || '',
          referral_code: generateReferralCode(first_name || username || id.toString()),
          bonus_points: 0,
          total_orders: 0,
        },
      ])
      .select()
      .single();

    if (createError) {
      console.error('Failed to create user:', createError);
      return null;
    }

    dbUser = newUser;
  }
  return dbUser;
}

export function toTelegramAppUser(dbUser) {
  return {
    id: dbUser.id,
    telegramId: dbUser.telegram_id,
    name: dbUser.name,
    username: dbUser.username,
    phone: dbUser.phone || '',
    photoUrl: dbUser.photo_url || '',
    bonusPoints: dbUser.bonus_points || 0,
    referralCode: dbUser.referral_code,
    referrals: dbUser.referrals || 0,
    referredBy: dbUser.referred_by,
    totalOrders: dbUser.total_orders || 0,
    role: dbUser.role || 'customer',
    favorites: dbUser.favorites || [],
    cart: dbUser.cart || [],
  };
}
