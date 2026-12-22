const NOTES = [523.25, 659.25, 783.99];

/** Three soft notes, one after the other. */
export function playChime(): void {
  const audio = new AudioContext();
  NOTES.forEach((pitch, index) => {
    playNote(audio, pitch, index * 0.22);
  });
}

function playNote(audio: AudioContext, pitch: number, delay: number): void {
  const start = audio.currentTime + delay;
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  tone.frequency.value = pitch;
  volume.gain.setValueAtTime(0.2, start);
  volume.gain.exponentialRampToValueAtTime(0.001, start + 0.6);
  tone.connect(volume).connect(audio.destination);
  tone.start(start);
  tone.stop(start + 0.6);
}
