import { sentryVitePlugin } from '@sentry/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'wxt'
import { archiveSourceMaps } from './lib/build/archive-source-maps'
import { licenseList } from './lib/build/third-party-licenses'

// biome-ignore lint/style/noProcessEnv: build config file needs env access
const env = process.env
const licenses = licenseList()

// See https://wxt.dev/api/config.html
// Sumo: extension ID ecofhaglfmcenbodjofeljcmbjidndea (public half of
// sigs/agent-crx-key.pem; packages/browser/build_sumo_agent.sh signs with it)
export default defineConfig({
  outDir: 'dist',
  modules: ['@wxt-dev/module-react'],
  hooks: {
    // All Vite builds (including Sentry uploads) finish before this hook; WXT's
    // ZIP and the release CRX packer then consume the extension without maps.
    'build:done': async (wxt, output) => {
      await archiveSourceMaps(wxt.config, output)
      await licenses.write(wxt.config)
    },
  },
  manifest: {
    name: 'Assistant',
    key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqtvrmZx6WWIzjEmwo1wY/hdK3qb085aeaxLGjEVBH1Rjnhbg1zZA7V1eP6Swvi4SV1x7MByphE22WiFXVI3GRuCLZ4vJ07nLv/xR+cadGUbvQkhQb9/tpKgKCRaA/pyQOnAXC6SlK6n8JvtTQFRbqdXmj5r0xBdjbBq4dnIWmQLNLGhFzOztimOJPOXcwHU5fopb/st5wIzago60YBqWzQk8Ghk+mcxv3tOrdR8iAdSLsMgIX5SPhn5OtyiVOL9579wYSEpFRsYVDKZPq9zdosLJhXKTphkFyKXoubkyMJ2j6n2xN2QTA1FrjVygD7EY1JmfOYWPYh3ZeVc4YwNRtwIDAQAB',
    // Sumo's own update endpoint, never cdn.browseros.com.
    update_url:
      'https://amplifiedarchitect.com/sumo/extensions/update-manifest.xml',
    // Nothing connects in. An empty list blocks every extension and web page
    // (an absent key would allow every extension).
    externally_connectable: {
      ids: [],
    },
    chrome_url_overrides: {
      newtab: 'app.html',
    },
    options_ui: {
      page: 'app.html#/settings',
      open_in_tab: true,
    },
    action: {
      default_icon: {
        16: 'icon/16.png',
        32: 'icon/32.png',
        48: 'icon/48.png',
        128: 'icon/128.png',
      },
      default_title: 'Ask Sumo',
    },
    permissions: [
      'system.cpu',
      'system.memory',
      'topSites',
      'storage',
      'unlimitedStorage',
      'scripting',
      'tabs',
      'tabGroups',
      'sidePanel',
      'bookmarks',
      'history',
      'sumo',
      'alarms',
      'webNavigation',
      'downloads',
      // Sumo: site icons come from the browser's local favicon cache.
      'favicon',
    ],
    host_permissions: ['http://127.0.0.1/*'],
  },
  vite: (configEnv) => ({
    build: {
      // Sumo: release builds emit no source maps at all (nothing to archive or
      // upload); development keeps inline maps for debugging.
      sourcemap: configEnv.mode === 'development' ? 'inline' : false,
    },
    plugins: [
      tailwindcss(),
      licenses.collect(),
      ...(env.SENTRY_AUTH_TOKEN
        ? [
            sentryVitePlugin({
              org: env.SENTRY_ORG,
              project: env.SENTRY_PROJECT,
              authToken: env.SENTRY_AUTH_TOKEN,
              // archiveSourceMaps retains full maps after every upload finishes.
            }),
          ]
        : []),
    ],
    // Vite's default dependency scan crawls every .html under the root and
    // skips build.outDir, but WXT passes outDir as an absolute path, so the
    // skip never matches. A previous run's dist/chrome-mv3-dev/*.html is then
    // scanned while WXT deletes it, the scan fails with ENOENT, and dev
    // starts without pre-bundled dependencies. Scan only the source pages.
    optimizeDeps: { entries: ['entrypoints/**/*.html'] },
  }),
})
