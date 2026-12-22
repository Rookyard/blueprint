import { playChime } from './chime';

/** Tells the person the tea is ready, with a notification when they allowed it. */
export async function announce(message: string): Promise<void> {
  playChime();
  if (await canNotify()) {
    new Notification('Kettle', { body: message });
  }
}

async function canNotify(): Promise<boolean> {
  if (!('Notification' in window)) return false;
  if (Notification.permission === 'default') {
    return (await Notification.requestPermission()) === 'granted';
  }
  return Notification.permission === 'granted';
}
