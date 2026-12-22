import type { BrowserToolEffect } from '../browser-tool-dispatch'

/** Queues grouping for tabs the agent created, and adopts tabs its step opened. */
export const applyTabGroups: BrowserToolEffect = ({ call, result }) => {
  if (!call.run?.panelsVisible || !call.run.tabGroup) return
  // Group synchronization is deliberately detached: Chrome grouping must not
  // delay or fail the browser operation whose result the model is awaiting.
  // Sumo: a tab that entered the group during this step (a link the
  // run clicked) is the run's.
  call.tabGroups.adoptOpened(call.run)
  if (result.isError || call.trace.created.size === 0) return
  call.tabGroups.addCreatedPages(call.run, [...call.trace.created])
}
