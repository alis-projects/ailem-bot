const UNIQUE_VIOLATION = '23505';

function generateReferralCode(name) {
  const prefix = (name || 'user').replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase();
  const suffix = Math.random().toString(36).substring(2, 8).toUpperCase();
  return `${prefix}${suffix}`;
}

export async function saveTelegramCustomer(supabaseAdmin, { id, first_name, last_name, username, photo_url, phone }) {
  const telegramId = id.toString();
  const fullName = `${first_name || ''} ${last_name || ''}`.trim();

  const find = () => supabaseAdmin.from('users').select('*').eq('telegram_id', telegramId).maybeSingle();

  // Check if user exists. Without an answer nobody is created.
  const { data: existingUser, error: readError } = await find();
  if (readError) {
    console.error('Failed to read user:', readError);
    return null;
  }

  // Checkout can save a delivery number while the Telegram login is in flight.
  // Check emptiness in the UPDATE itself, including after concurrent signup.
  async function fillPhone(user) {
    if (!user || !phone || user.phone) return user;
    const query = supabaseAdmin.from('users').update({ phone }).eq('id', user.id);
    const empty = user.phone == null ? query.is('phone', null) : query.eq('phone', '');
    const { data, error } = await empty.select().maybeSingle();
    if (error) return null;
    if (data) return data;
    const current = (await find()).data;
    return current?.phone ? current : null;
  }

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
    const create = () => supabaseAdmin
      .from('users')
      .insert({
        telegram_id: telegramId,
        ...(phone && { phone }),
        name: fullName || username || `User ${id}`,
        username: username || `user${id}`,
        photo_url: photo_url || '',
        referral_code: generateReferralCode(first_name || username || id.toString()),
        bonus_points: 0,
        total_orders: 0,
      })
      .select()
      .single();

    let { data: newUser, error: createError } = await create();
    if (createError?.code === UNIQUE_VIOLATION) {
      // The same customer has just been created by a sign-in at the same
      // moment, or else the referral code is taken.
      const { data: other, error } = await find();
      if (other) return fillPhone(other);
      if (!error) ({ data: newUser, error: createError } = await create());
    }
    if (createError) {
      console.error('Failed to create user:', createError?.code);
      return null;
    }

    dbUser = newUser;
  }
  return fillPhone(dbUser);
}

export function toMobileCustomer(dbUser) {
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
