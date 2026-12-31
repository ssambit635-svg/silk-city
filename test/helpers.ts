let failures = 0;
let passes = 0;

export function check(name: string, cond: boolean, info = '') {
  if (cond) {
    passes++;
    console.log(`PASS  ${name}${info ? ` — ${info}` : ''}`);
  } else {
    failures++;
    console.log(`FAIL  ${name}${info ? ` — ${info}` : ''}`);
  }
}

export function finish(suite: string) {
  console.log(failures === 0 ? `${suite}: ALL PASS (${passes})` : `${suite}: ${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

export function approx(a: number, b: number, eps = 0.02) {
  return Math.abs(a - b) <= eps;
}
