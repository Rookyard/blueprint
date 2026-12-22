import { useEffect, useRef, useState } from 'react';

export interface Countdown {
  left: number;
  total: number;
  running: boolean;
  start(): void;
  pause(): void;
  reset(seconds?: number): void;
}

/** Counts down in seconds and calls `onDone` once when it reaches zero. */
export function useCountdown(seconds: number, onDone: () => void): Countdown {
  const [total, setTotal] = useState(seconds);
  const [left, setLeft] = useState(seconds);
  const [running, setRunning] = useState(false);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    if (!running) return;
    const endsAt = Date.now() + left * 1000;
    const tick = setInterval(() => {
      const next = (endsAt - Date.now()) / 1000;
      if (next <= 0) {
        setRunning(false);
        setLeft(0);
        done.current();
      } else {
        setLeft(next);
      }
    }, 200);
    return () => clearInterval(tick);
  }, [running]);

  function reset(next = total) {
    setRunning(false);
    setTotal(next);
    setLeft(next);
  }

  return {
    left,
    total,
    running,
    start: () => setRunning(true),
    pause: () => setRunning(false),
    reset,
  };
}
