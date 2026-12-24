// Quick check of a deployed site after a release: npm run smoke -- https://taxsenseindia.vercel.app
// Reads only. No sign-in, no AI call, nothing saved.
const base = process.argv[2]?.replace(/\/+$/, '');
if (!/^https?:\/\//.test(base ?? '')) {
  console.error('Usage: npm run smoke -- https://<address>');
  process.exit(1);
}

let failed = 0;
async function check(name, path, test) {
  let problem;
  try {
    const res = await fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(20_000) });
    problem = test(res, await res.text());
  } catch (err) {
    problem = err.message;
  }
  if (problem) failed++;
  console.log(`${problem ? 'FAIL' : 'pass'} ${name}${problem ? `: ${problem}` : ''}`);
}

const status = (res, want) => res.status !== want && `answered ${res.status}, expected ${want}`;
let script;
for (const path of ['/', '/start', '/privacy', '/terms']) {
  await check(`page ${path}`, path, (res, body) => {
    script ??= body.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
    return status(res, 200) || (!body.includes('id="root"') && 'not the TaxSense page');
  });
}
await check('app code', script ?? '/assets/missing.js', (res) =>
  status(res, 200) || (!res.headers.get('content-type')?.includes('javascript') && 'not JavaScript'));
await check('security headers', '/', (res) => {
  const missing = ['content-security-policy', 'strict-transport-security', 'x-content-type-options'].filter((h) => !res.headers.has(h));
  return missing.length > 0 && `missing ${missing.join(', ')}`;
});
await check('health (database, Redis, settings)', '/api/health', (res, body) => status(res, 200) && `${status(res, 200)} ${body.slice(0, 300)}`);
await check('session', '/api/session', (res) => status(res, 200));
await check('saved data needs sign-in', '/api/workspace', (res) => status(res, 401));

console.log(failed ? `${failed} checks failed.` : 'All checks passed.');
process.exit(failed ? 1 : 0);
