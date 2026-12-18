export function localStagingEnabled(flag, env = process.env) {
  if (env[flag] !== '1') return false;
  try {
    const url = new URL(env.NEXT_PUBLIC_SUPABASE_URL);
    return ['http:', 'https:'].includes(url.protocol) &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
      !url.username && !url.password;
  } catch {
    return false;
  }
}
