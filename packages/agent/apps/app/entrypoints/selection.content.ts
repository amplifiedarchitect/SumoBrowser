import {
  MAX_SELECTED_TEXT_LENGTH,
  RuntimeMessageType,
  sendRuntimeMessage,
} from '@/lib/messaging/runtime/runtimeMessages'

// A content script runs inside the page's process and has no storage access
// (the background sets storage to trusted contexts only): it reports the
// selection and the background keeps it.
export default defineContentScript({
  matches: ['*://*/*'],
  runAt: 'document_idle',
  main() {
    let reported = false
    document.addEventListener('mouseup', () => {
      const text = window.getSelection()?.toString().trim() ?? ''
      if (!text && !reported) return
      reported = text.length > 0
      void sendRuntimeMessage(RuntimeMessageType.selectionChanged, {
        text: text.slice(0, MAX_SELECTED_TEXT_LENGTH),
      }).catch(() => undefined)
    })
  },
})
