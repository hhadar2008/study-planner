/* תנאי השובר, משותף לאפליקציה ולדף הניהול */
export const VOUCHER_POINTS = 2000;
export const VOUCHER_DAYS = 20;

/** data: {points, pointsByDay, voucher}. הספירה מתחילה מחדש אחרי כל שובר */
export function voucherStatus(data, now = Date.now()) {
  const last = data?.voucher || {};
  const allDays = Object.values(data?.pointsByDay || {}).filter((p) => p > 0).length;
  const points = Math.max(0, (Number(data?.points) || 0) - (last.points || 0));
  const days = Math.max(0, allDays - (last.days || 0));
  const month = (t) => `${new Date(t).getFullYear()}-${new Date(t).getMonth()}`;
  const thisMonth = Boolean(last.at) && month(last.at) === month(now);
  return {
    points,
    days,
    allDays,
    thisMonth,
    eligible: points >= VOUCHER_POINTS && days >= VOUCHER_DAYS && !thisMonth,
  };
}
