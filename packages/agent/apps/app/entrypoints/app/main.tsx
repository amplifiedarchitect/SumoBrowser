import React from 'react'
import ReactDOM from 'react-dom/client'
import '@/styles/global.css'
import { ThemeProvider } from '@/components/theme-provider.tsx'
import { Toaster } from '@/components/ui/sonner'
import { QueryProvider } from '@/lib/query/QueryProvider'
import { sentryRootErrorHandler } from '@/lib/sentry/sentryRootErrorHandler.ts'
import { installAgentServerAuth } from '@/lib/sumo/agent-server-auth'
import { App } from './App'

// Every request to the agent server carries Sumo's launch key.
installAgentServerAuth()

const $root = document.getElementById('root')

if ($root) {
  ReactDOM.createRoot($root, sentryRootErrorHandler).render(
    <React.StrictMode>
      <QueryProvider>
        <ThemeProvider>
          <App />
          <Toaster />
        </ThemeProvider>
      </QueryProvider>
    </React.StrictMode>,
  )
}
