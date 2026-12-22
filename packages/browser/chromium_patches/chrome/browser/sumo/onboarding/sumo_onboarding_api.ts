diff --git a/chrome/browser/sumo/onboarding/sumo_onboarding_api.ts b/chrome/browser/sumo/onboarding/sumo_onboarding_api.ts
new file mode 100644
index 0000000000000000000000000000000000000000..944697bd191c92a7e607f36684ebbf5fbcea16b8
--- /dev/null
+++ b/chrome/browser/sumo/onboarding/sumo_onboarding_api.ts
@@ -0,0 +1,99 @@
+// Copyright 2026 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+export const SUMO_ONBOARDING_API_VERSION = 1 as const;
+
+export type SumoImportItem = 'history'|'bookmarks'|'cookies'|'passwords'|
+    'searchEngines'|'autofill'|'extensions';
+
+export type SumoImportStatus =
+    'idle'|'detecting'|'ready'|'importing'|'succeeded'|'failed'|'completed';
+
+// Optional v1 extension: UI resources and native Chromium ship independently.
+export type SumoSetupState = 'idle'|'preparing'|'failed'|'ready';
+
+export const SumoOnboardingMessage = {
+  PAGE_READY: 'sumoOnboardingPageReady',
+  REFRESH_SOURCES: 'sumoOnboardingRefreshSources',
+  START_IMPORT: 'sumoOnboardingStartImport',
+  COMPLETE: 'sumoOnboardingComplete',
+  RETRY_SETUP: 'sumoOnboardingRetrySetup',
+} as const;
+
+export type SumoOnboardingMessage =
+    typeof SumoOnboardingMessage[keyof typeof SumoOnboardingMessage];
+
+export interface SumoImportSource {
+  id: string;
+  displayName: string;
+  browserName: string;
+  profileName: string;
+  accountName: string;
+  isManaged: boolean;
+  supportedItems: SumoImportItem[];
+  recommendedItems: SumoImportItem[];
+}
+
+export interface SumoImportProgress {
+  currentItem?: SumoImportItem;
+  currentSourceId?: string;
+  currentSourceName?: string;
+  completedItems: SumoImportItem[];
+  totalItems: number;
+  completedSources?: number;
+  totalSources?: number;
+}
+
+export interface SumoOnboardingError {
+  code: string;
+  message: string;
+}
+
+export type SumoImportSourceResultStatus =
+    'importing'|'succeeded'|'failed';
+
+export interface SumoImportSourceResult {
+  sourceId: string;
+  displayName: string;
+  status: SumoImportSourceResultStatus;
+}
+
+export interface SumoOnboardingState {
+  apiVersion: typeof SUMO_ONBOARDING_API_VERSION;
+  status: SumoImportStatus;
+  setupState?: SumoSetupState;
+  sources: SumoImportSource[];
+  progress?: SumoImportProgress;
+  error?: SumoOnboardingError;
+  /** Single-source imports report one per-source result. */
+  results?: SumoImportSourceResult[];
+}
+
+/**
+ * Starts one source import.
+ *
+ * Must be sent directly from the visible Import action. The browser process
+ * rejects hidden or non-interactive startImport messages because importing
+ * cookies/passwords can trigger the macOS Chrome Safe Storage keychain prompt.
+ */
+export interface SumoStartImportRequest {
+  sourceId: string;
+  items?: SumoImportItem[];
+}
+
+export interface SumoOnboardingClient {
+  receiveState(state: SumoOnboardingState): void;
+}
+
+export interface SumoOnboardingChrome {
+  send(message: SumoOnboardingMessage, args?: unknown[]): void;
+}
+
+declare global {
+  interface Window {
+    sumoOnboarding?: SumoOnboardingClient;
+  }
+
+  const chrome: SumoOnboardingChrome;
+}
