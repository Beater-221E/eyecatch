import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

const channel = process.env.CHROME_CHANNEL || (existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe') ? 'chrome' : undefined)
export default defineConfig({
  testDir:'tests/browser',
  outputDir:'test-results/browser',
  snapshotPathTemplate: '{testDir}/golden/{arg}{ext}',
  workers:1, reporter:'list',
  expect: { timeout: 8000, toHaveScreenshot: { maxDiffPixelRatio: .012, threshold: .16 } },
  use: {
    baseURL: 'http://127.0.0.1:4197',
    browserName: 'chromium', channel, viewport:{width:1280,height:800},
    launchOptions:{ args:['--enable-unsafe-swiftshader','--use-fake-device-for-media-stream'] }
  },
  globalSetup: './tests/browser/server.ts'
})
