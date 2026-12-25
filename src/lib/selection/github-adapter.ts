export type GithubResult = { status: 'ok' | 'timeout' | 'error' | 'disabled' };
export interface GithubReviewAdapter {
  inspect(url: string, signal: AbortSignal): Promise<GithubResult>;
}
// No network implementation is enabled.
export const disabledGithubAdapter: GithubReviewAdapter = {
  async inspect() { return { status: 'disabled' }; },
};
export const localGithubTestAdapter = (mode: 'ok' | 'timeout' | 'error'): GithubReviewAdapter => ({
  async inspect(_url, signal) {
    if (mode === 'timeout') return new Promise(resolve => {
      if (signal.aborted) resolve({ status: 'timeout' });
      else signal.addEventListener('abort', () => resolve({ status: 'timeout' }), { once: true });
    });
    if (mode === 'error') throw new Error('Synthetic adapter failure');
    return { status: 'ok' };
  },
});
export async function inspectGithub(adapter: GithubReviewAdapter, url: string, timeoutMs = 500): Promise<GithubResult> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      adapter.inspect(url, controller.signal),
      new Promise<GithubResult>(resolve => {
        timer = setTimeout(() => { resolve({ status: 'timeout' }); controller.abort(); }, timeoutMs);
      }),
    ]);
  } catch { return { status: 'error' }; }
  finally { if (timer) clearTimeout(timer); }
}
