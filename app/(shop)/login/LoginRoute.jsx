'use client';

import { useSearchParams } from 'next/navigation';
import { useAppNavigate } from '../../../src/hooks/useAppNavigate';
import { loginReturnPage } from '../../../src/utils/navigation';
import LoginPage from '../../../src/components/pages/LoginPage';

export default function LoginRoute({ telegramReady }) {
  const onNavigate = useAppNavigate();
  const searchParams = useSearchParams();

  return (
    <LoginPage
      onNavigate={onNavigate}
      returnTo={loginReturnPage(searchParams.get('returnTo'))}
      error={searchParams.get('error')}
      telegramReady={telegramReady}
    />
  );
}
