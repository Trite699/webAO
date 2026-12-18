import { applyTimerPacket, clockText } from "../../utils/vpTimer";

/**
 * Handles a timer update (TI#<id>#<type>#<time>#%), same as AO2:
 *  0 = start / resume / sync at <time> ms (<= 0 stops it)
 *  1 = pause at <time> ms (<= 0 stops it)
 *  2 = show the timer
 *  3 = hide the timer
 * @param {Array} args packet arguments
 */
export const handleTI = (args: string[]) => {
  const timerid = Number(args[1]);
  const type = Number(args[2]);
  const timer_value = Number(args[3]);

  applyTimerPacket(timerid, type, timer_value);

  // keep the (hidden) per-timer labels in the Timers box in step
  const label = document.getElementById(`client_timer${timerid}`);
  if (label) {
    if (type === 0 || type === 1) label.innerText = clockText(timerid);
    if (type === 2) label.style.display = "";
    if (type === 3) label.style.display = "none";
  }
};
