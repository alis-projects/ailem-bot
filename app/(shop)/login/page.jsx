import { getTelegramWebLogin } from '../../../src/lib/telegramWebLogin';
import LoginRoute from './LoginRoute';

export default function Page() {
  return <LoginRoute telegramReady={getTelegramWebLogin() !== null} />;
}
