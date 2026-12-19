import { CloudAccountRepo } from '../persistence/cloudHandler';

export async function isProxyAccountAvailable(id: string): Promise<boolean> {
  const account = await CloudAccountRepo.getAccount(id);
  return account?.status === 'active' && account.proxy_enabled === true;
}
