// Generate web-based referral link
export const generateReferralLink = (referralCode) => {
  return `https://www.ailem.uz?ref=${referralCode}`;
};

// Share referral link using Web Share API with clipboard fallback
export const shareReferralLink = (referralCode, _botUsername, userName = 'someone') => {
  const referralLink = generateReferralLink(referralCode);
  const message = `🎁 Ailem do'koniga qo'shiling va bonus ball oling!\n\n👉 ${referralLink}\n\nReferral kodim: ${referralCode}`;

  if (navigator.share) {
    navigator.share({
      title: 'Ailem Referral',
      text: message,
      url: referralLink
    }).catch(err => console.error('Error sharing:', err));
  } else {
    navigator.clipboard.writeText(referralLink);
    alert('Referral link nusxalandi!');
  }
};
