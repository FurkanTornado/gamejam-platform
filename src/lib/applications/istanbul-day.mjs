export function istanbulDay(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const value = (type) => parts.find(part => part.type === type).value;
  return value('year') + '-' + value('month') + '-' + value('day');
}
