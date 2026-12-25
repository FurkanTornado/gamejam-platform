const zone = 'Europe/Istanbul';
const parts = new Intl.DateTimeFormat('en-CA', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function istanbulLocalInput(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const fields = Object.fromEntries(parts.formatToParts(date).map(p => [p.type, p.value]));
  return `${fields.year}-${fields.month}-${fields.day}T${fields.hour}:${fields.minute}`;
}

export function fromIstanbulLocalInput(value: string): string | null {
  return value ? new Date(value + '+03:00').toISOString() : null;
}

export function formatIstanbulDeadline(value: string): string {
  const date = new Date(value);
  const day = new Intl.DateTimeFormat('tr-TR', {
    timeZone: zone, day: 'numeric', month: 'long', year: 'numeric',
  }).format(date);
  const time = new Intl.DateTimeFormat('tr-TR', {
    timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(date).replace(':', '.');
  return day + ' ' + time + ' (Türkiye saati)';
}
