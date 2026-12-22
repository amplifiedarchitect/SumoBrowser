#!/usr/bin/env bun

import { runProdResourceBuild } from '@sumo/build-server-tools'

import { sumoServerBuildProduct } from './server/descriptor'

runProdResourceBuild(sumoServerBuildProduct, process.argv.slice(2)).catch(
  (error) => {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`\n✗ ${message}\n`)
    process.exit(1)
  },
)
