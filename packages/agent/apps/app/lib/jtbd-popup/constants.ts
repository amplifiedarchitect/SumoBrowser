export const JTBD_POPUP_CONSTANTS = {
  // Sumo: the survey posts the install id and answers to a Sumo-run
  // service (jtbd-agent.fly.dev), so it is never offered.
  ENABLED: false,
  // Show popup after this many messages
  MESSAGE_THRESHOLD: 10,
  // Show to 1 in N users (samplingId % N === 0)
  // Set to 1 to show to everyone
  SAMPLING_DIVISOR: 1,
  // Show "don't show again" checkbox after popup has been shown this many times
  DONT_SHOW_AGAIN_AFTER: 2,
} as const
