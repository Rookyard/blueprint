/** 95 becomes "1:35". */
export function formatTime(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds));
  const minutes = Math.floor(whole / 60);
  return `${minutes}:${twoDigits(whole % 60)}`;
}

/** "Today, 4:05 PM" or "Dec 3, 4:05 PM". */
export function formatWhen(time: number): string {
  const date = new Date(time);
  const day = isToday(date)
    ? 'Today'
    : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `${day}, ${date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}

function isToday(date: Date): boolean {
  return date.toDateString() === new Date().toDateString();
}

function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}
