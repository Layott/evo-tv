/**
 * Whether the player's overlays (control bar and the Live badge) are drawn.
 *
 * One rule for both so they can never disagree: shown while the idle timer has
 * not fired, and always shown while paused.
 */
export function overlaysVisible(showControls: boolean, playing: boolean): boolean {
  return showControls || !playing;
}
