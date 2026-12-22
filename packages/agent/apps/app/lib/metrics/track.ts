/**
 * Sumo: no analytics. Upstream sent every event, with the extension and
 * browser versions, to a hosted analytics service through the browser; like/dislike events carried
 * the full message text. Sumo removed that pipeline from the browser, the
 * server and this extension. Call sites stay so upstream changes merge cleanly;
 * this function records and sends nothing.
 *
 * @public
 */
export function track(
  _eventName: string,
  _properties?: Record<string, unknown>,
): void {}
