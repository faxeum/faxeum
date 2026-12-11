// Time limits in the tests are set on a fast laptop. CI runners are about five times slower, so there each limit is
// five times longer: still far below what a scan that goes quadratic on a big paste would take.
export const budget = (ms: number): number => (import.meta.env.CI ? ms * 5 : ms);
