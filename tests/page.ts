/**
 * Makes the pretend page of the screen tests wait where a browser waits: `selectionchange` comes once, after
 * whatever moved the selection is done. The pretend page sends it from inside, and the editor can't have that
 * while it's still drawing.
 */
if (typeof document !== 'undefined') {
  const send = document.dispatchEvent.bind(document);
  // The real one, also in a test that has clocks of its own.
  const later = setTimeout;
  let isWaiting = false;
  document.dispatchEvent = (event) => {
    if (event.type !== 'selectionchange') return send(event);
    if (isWaiting) return true;
    isWaiting = true;
    later(() => {
      isWaiting = false;
      send(event);
    }, 0);
    return true;
  };
}
