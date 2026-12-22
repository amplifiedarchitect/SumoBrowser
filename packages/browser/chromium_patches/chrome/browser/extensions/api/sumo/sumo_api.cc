diff --git a/chrome/browser/extensions/api/sumo/sumo_api.cc b/chrome/browser/extensions/api/sumo/sumo_api.cc
new file mode 100644
index 0000000000000000000000000000000000000000..51ded7021c874cb62e8489891ae4b652e60d9c80
--- /dev/null
+++ b/chrome/browser/extensions/api/sumo/sumo_api.cc
@@ -0,0 +1,418 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/extensions/api/sumo/sumo_api.h"
+
+#include <algorithm>
+#include <memory>
+#include <optional>
+#include <string>
+#include <utility>
+
+#include "base/files/file_util.h"
+#include "base/logging.h"
+#include "base/strings/utf_string_conversions.h"
+#include "base/time/time.h"
+#include "base/values.h"
+#include "base/version_info/version_info.h"
+#include "build/build_config.h"
+#include "chrome/browser/browser_process.h"
+#include "chrome/browser/infobars/confirm_infobar_creation_allowlist.h"
+#include "chrome/browser/infobars/confirm_infobar_creator.h"
+#include "chrome/browser/platform_util.h"
+#include "chrome/browser/profiles/profile.h"
+#include "chrome/browser/sumo/core/sumo_constants.h"
+#include "chrome/browser/sumo/core/sumo_launch_keys.h"
+#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
+#include "chrome/browser/ui/browser_window/public/profile_browser_collection.h"
+#include "chrome/browser/ui/select_file_policy/chrome_select_file_policy.h"
+#include "chrome/browser/ui/tabs/tab_strip_model.h"
+#include "chrome/browser/ui/toasts/api/toast_id.h"
+#include "chrome/browser/ui/toasts/toast_controller.h"
+#include "chrome/common/extensions/api/sumo.h"
+#include "components/infobars/content/content_infobar_manager.h"
+#include "components/infobars/core/infobar.h"
+#include "components/infobars/core/infobar_delegate.h"
+#include "components/infobars/core/simple_alert_infobar_delegate.h"
+
+#if BUILDFLAG(IS_MAC)
+#include "chrome/browser/extensions/api/sumo/sumo_attention_mac.h"
+#endif
+#include "components/prefs/pref_service.h"
+#include "content/public/browser/web_contents.h"
+#include "ui/shell_dialogs/selected_file_info.h"
+
+namespace extensions {
+namespace api {
+
+namespace {
+
+PrefService* FindPrefService(const std::string& pref_name, Profile* profile) {
+  PrefService* local_state = g_browser_process->local_state();
+  if (local_state && local_state->FindPreference(pref_name)) {
+    return local_state;
+  }
+
+  PrefService* profile_prefs = profile->GetPrefs();
+  if (profile_prefs && profile_prefs->FindPreference(pref_name)) {
+    return profile_prefs;
+  }
+
+  return nullptr;
+}
+
+std::string GetPrefTypeName(const base::Value* value) {
+  switch (value->type()) {
+    case base::Value::Type::BOOLEAN:
+      return "boolean";
+    case base::Value::Type::INTEGER:
+    case base::Value::Type::DOUBLE:
+      return "number";
+    case base::Value::Type::STRING:
+      return "string";
+    case base::Value::Type::LIST:
+      return "list";
+    case base::Value::Type::DICT:
+      return "dictionary";
+    default:
+      return "unknown";
+  }
+}
+
+}  // namespace
+
+bool SumoApiFunction::PreRunValidation(std::string* error) {
+  if (!ExtensionFunction::PreRunValidation(error)) {
+    return false;
+  }
+  if (!::sumo::IsAgentExtension(extension_id())) {
+    *error = "Only Sumo's agent may use chrome.sumo";
+    return false;
+  }
+  return true;
+}
+
+ExtensionFunction::ResponseAction SumoGetPrefFunction::Run() {
+  std::optional<sumo::GetPref::Params> params =
+      sumo::GetPref::Params::Create(args());
+  EXTENSION_FUNCTION_VALIDATE(params);
+
+  // Sumo's own parts read the agent server's per-launch key here; no pref
+  // holds it, so it is never written to disk (release-plan §1 "Ports and
+  // keys").
+  if (params->name == sumo_keys::kLaunchKeyPrefName) {
+    sumo::PrefObject key_obj;
+    key_obj.key = params->name;
+    key_obj.type = "string";
+    key_obj.value = base::Value(sumo_keys::LaunchKey());
+    return RespondNow(ArgumentList(sumo::GetPref::Results::Create(key_obj)));
+  }
+
+  Profile* profile = Profile::FromBrowserContext(browser_context());
+  PrefService* prefs = FindPrefService(params->name, profile);
+
+  if (!prefs) {
+    return RespondNow(Error("Preference not found: " + params->name));
+  }
+
+  sumo::PrefObject pref_obj;
+  pref_obj.key = params->name;
+
+  // The effective value, so values forced by policy or the command line
+  // (e.g. --disable-sumo-features) show through.
+  const base::Value* value = prefs->FindPreference(params->name)->GetValue();
+
+  pref_obj.type = GetPrefTypeName(value);
+  pref_obj.value = value->Clone();
+
+  return RespondNow(
+      ArgumentList(sumo::GetPref::Results::Create(pref_obj)));
+}
+
+ExtensionFunction::ResponseAction SumoSetPrefFunction::Run() {
+  std::optional<sumo::SetPref::Params> params =
+      sumo::SetPref::Params::Create(args());
+  EXTENSION_FUNCTION_VALIDATE(params);
+
+  // Security: only allow modifying sumo.* prefs, and the third-party cookie
+  // setting (Settings > Shields > Block third-party cookies), only to "allow"
+  // (0) or "block third-party" (1).
+  const bool is_cookie_setting = params->name == "profile.cookie_controls_mode";
+  if (is_cookie_setting &&
+      !(params->value.is_int() &&
+        (params->value.GetInt() == 0 || params->value.GetInt() == 1))) {
+    return RespondNow(Error("The cookie setting must be 0 or 1"));
+  }
+  if (!is_cookie_setting && !params->name.starts_with("sumo.")) {
+    return RespondNow(Error("Only sumo.* preferences can be modified"));
+  }
+
+  Profile* profile = Profile::FromBrowserContext(browser_context());
+  PrefService* prefs = FindPrefService(params->name, profile);
+
+  if (!prefs) {
+    return RespondNow(Error("Preference not found: " + params->name));
+  }
+
+  prefs->Set(params->name, params->value);
+
+  return RespondNow(ArgumentList(sumo::SetPref::Results::Create(true)));
+}
+
+ExtensionFunction::ResponseAction SumoGetVersionNumberFunction::Run() {
+  std::string version = std::string(version_info::GetVersionNumber());
+
+  return RespondNow(
+      ArgumentList(sumo::GetVersionNumber::Results::Create(version)));
+}
+
+ExtensionFunction::ResponseAction
+SumoGetSumoVersionNumberFunction::Run() {
+  std::string version = std::string(version_info::GetSumoVersionNumber());
+
+  return RespondNow(ArgumentList(
+      sumo::GetSumoVersionNumber::Results::Create(version)));
+}
+
+namespace {
+
+constexpr char kCouldNotShowSelectFileDialogError[] =
+    "Could not show file dialog";
+
+ui::SelectFileDialog::Type GetDialogType(
+    const std::optional<sumo::SelectionType>& type) {
+  if (type.has_value() && *type == sumo::SelectionType::kFolder) {
+    return ui::SelectFileDialog::SELECT_FOLDER;
+  }
+  return ui::SelectFileDialog::SELECT_OPEN_FILE;
+}
+
+}  // namespace
+
+SumoChoosePathFunction::SumoChoosePathFunction() = default;
+
+SumoChoosePathFunction::~SumoChoosePathFunction() {
+  // Clean up pending file dialogs to prevent callbacks to a destroyed object.
+  if (select_file_dialog_.get()) {
+    select_file_dialog_->ListenerDestroyed();
+  }
+}
+
+ExtensionFunction::ResponseAction SumoChoosePathFunction::Run() {
+  std::optional<sumo::ChoosePath::Params> params =
+      sumo::ChoosePath::Params::Create(args());
+  EXTENSION_FUNCTION_VALIDATE(params);
+
+  content::WebContents* web_contents = GetSenderWebContents();
+  if (!web_contents) {
+    return RespondNow(Error(kCouldNotShowSelectFileDialogError));
+  }
+
+  ui::SelectFileDialog::Type dialog_type =
+      ui::SelectFileDialog::SELECT_OPEN_FILE;
+  std::u16string title;
+  base::FilePath starting_path;
+
+  if (params->options) {
+    dialog_type = GetDialogType(params->options->type);
+
+    if (params->options->title) {
+      title = base::UTF8ToUTF16(*params->options->title);
+    }
+
+    if (params->options->starting_directory) {
+      starting_path =
+          base::FilePath::FromUTF8Unsafe(*params->options->starting_directory);
+      // Validate path exists; if not, use empty path (OS default)
+      if (!base::DirectoryExists(starting_path)) {
+        starting_path = base::FilePath();
+      }
+    }
+  }
+
+  gfx::NativeWindow owning_window =
+      platform_util::GetTopLevel(web_contents->GetNativeView());
+
+  select_file_dialog_ = ui::SelectFileDialog::Create(
+      this, std::make_unique<ChromeSelectFilePolicy>(web_contents));
+
+  select_file_dialog_->SelectFile(
+      dialog_type, title, starting_path,
+      nullptr,                       // file_types
+      0,                             // file_type_index
+      base::FilePath::StringType(),  // default_extension
+      owning_window);
+
+  // prevent destruction while dialog is showing
+  AddRef();
+  return RespondLater();
+}
+
+void SumoChoosePathFunction::FileSelected(const ui::SelectedFileInfo& file,
+                                               int index) {
+  sumo::SelectedPath result;
+  result.path = file.path().AsUTF8Unsafe();
+  result.name = file.path().BaseName().AsUTF8Unsafe();
+
+  Respond(ArgumentList(sumo::ChoosePath::Results::Create(result)));
+  Release();
+}
+
+void SumoChoosePathFunction::FileSelectionCanceled() {
+  // Return null to indicate cancellation (not an error)
+  base::ListValue results;
+  results.Append(base::Value());
+  Respond(ArgumentList(std::move(results)));
+  Release();
+}
+
+ExtensionFunction::ResponseAction SumoShowToastFunction::Run() {
+  std::optional<sumo::ShowToast::Params> params =
+      sumo::ShowToast::Params::Create(args());
+  EXTENSION_FUNCTION_VALIDATE(params);
+
+  if (params->message.empty()) {
+    return RespondNow(Error("Toast message must not be empty"));
+  }
+
+  Profile* profile = Profile::FromBrowserContext(browser_context());
+  ProfileBrowserCollection* browser_collection =
+      ProfileBrowserCollection::GetForProfile(profile);
+  BrowserWindowInterface* browser =
+      browser_collection ? browser_collection->GetLastActiveBrowser() : nullptr;
+  if (!browser) {
+    return RespondNow(Error("No active browser window"));
+  }
+
+  ToastController* toast_controller = ToastController::From(browser);
+  if (!toast_controller) {
+    return RespondNow(Error("Toast controller unavailable"));
+  }
+
+  ToastParams toast_params(ToastId::kSumoToast);
+  toast_params.body_string_override = base::UTF8ToUTF16(params->message);
+  if (params->duration_ms) {
+    constexpr int kMinDurationMs = 1000;
+    constexpr int kMaxDurationMs = 30000;
+    toast_params.timeout_override = base::Milliseconds(
+        std::clamp(*params->duration_ms, kMinDurationMs, kMaxDurationMs));
+  }
+
+  const bool shown = toast_controller->MaybeShowToast(std::move(toast_params));
+  return RespondNow(
+      ArgumentList(sumo::ShowToast::Results::Create(shown)));
+}
+
+// Bridges chrome.sumo.showInfoBar to Chrome's tab-scoped alert infobar.
+ExtensionFunction::ResponseAction SumoShowInfoBarFunction::Run() {
+  std::optional<sumo::ShowInfoBar::Params> params =
+      sumo::ShowInfoBar::Params::Create(args());
+  EXTENSION_FUNCTION_VALIDATE(params);
+
+  if (params->message.empty()) {
+    return RespondNow(Error("InfoBar message must not be empty"));
+  }
+
+  Profile* profile = Profile::FromBrowserContext(browser_context());
+  ProfileBrowserCollection* browser_collection =
+      ProfileBrowserCollection::GetForProfile(profile);
+  BrowserWindowInterface* browser =
+      browser_collection ? browser_collection->GetLastActiveBrowser() : nullptr;
+  if (!browser) {
+    return RespondNow(Error("No active browser window"));
+  }
+
+  content::WebContents* contents =
+      browser->GetTabStripModel()->GetActiveWebContents();
+  if (!contents) {
+    return RespondNow(Error("No active tab"));
+  }
+
+  infobars::ContentInfoBarManager* infobar_manager =
+      infobars::ContentInfoBarManager::FromWebContents(contents);
+  if (!infobar_manager) {
+    return RespondNow(Error("InfoBar manager unavailable"));
+  }
+
+  const bool shown =
+      infobar_manager
+          ->AddInfoBar(CreateConfirmInfoBar(
+              ConfirmInfoBarCreationAllowlist::GetPassKeyForSumo(),
+              std::make_unique<SimpleAlertInfoBarDelegate>(
+                  infobars::InfoBarDelegate::
+                      SUMO_EXTENSION_INFOBAR_DELEGATE,
+                  nullptr, base::UTF8ToUTF16(params->message),
+                  /*auto_expire=*/true, /*should_animate=*/true,
+                  /*closeable=*/true)))
+          != nullptr;
+
+  return RespondNow(
+      ArgumentList(sumo::ShowInfoBar::Results::Create(shown)));
+}
+
+// ----------------------------------------------------------------------------
+// SumoShowItemInFolderFunction implementation (Sumo: chat file links)
+// ----------------------------------------------------------------------------
+
+ExtensionFunction::ResponseAction SumoShowItemInFolderFunction::Run() {
+  std::optional<sumo::ShowItemInFolder::Params> params =
+      sumo::ShowItemInFolder::Params::Create(args());
+  EXTENSION_FUNCTION_VALIDATE(params);
+
+  base::FilePath path = base::FilePath::FromUTF8Unsafe(params->path);
+  if (path.empty()) {
+    return RespondNow(Error("Empty path"));
+  }
+
+  Profile* profile = Profile::FromBrowserContext(browser_context());
+  if (!profile) {
+    return RespondNow(Error("No browser context"));
+  }
+
+  // Reveals (does not open/execute) the item in the OS file manager.
+  platform_util::ShowItemInFolder(profile, path);
+  return RespondNow(NoArguments());
+}
+
+// Bridges chrome.sumo.requestAttention to the macOS dock bounce. Other
+// platforms report false; extensions there can use chrome.windows.update's
+// drawAttention instead.
+ExtensionFunction::ResponseAction SumoRequestAttentionFunction::Run() {
+  std::optional<sumo::RequestAttention::Params> params =
+      sumo::RequestAttention::Params::Create(args());
+  EXTENSION_FUNCTION_VALIDATE(params);
+
+  bool requested = false;
+#if BUILDFLAG(IS_MAC)
+  const bool critical = params->options && params->options->critical &&
+                        *params->options->critical;
+  requested = sumo_attention::RequestAttention(critical);
+#endif
+  return RespondNow(ArgumentList(
+      sumo::RequestAttention::Results::Create(requested)));
+}
+
+ExtensionFunction::ResponseAction SumoCancelAttentionFunction::Run() {
+#if BUILDFLAG(IS_MAC)
+  sumo_attention::CancelAttention();
+#endif
+  return RespondNow(NoArguments());
+}
+
+ExtensionFunction::ResponseAction SumoSetDockBadgeFunction::Run() {
+  std::optional<sumo::SetDockBadge::Params> params =
+      sumo::SetDockBadge::Params::Create(args());
+  EXTENSION_FUNCTION_VALIDATE(params);
+
+  bool set = false;
+#if BUILDFLAG(IS_MAC)
+  sumo_attention::SetDockBadge(params->text);
+  set = true;
+#endif
+  return RespondNow(
+      ArgumentList(sumo::SetDockBadge::Results::Create(set)));
+}
+
+}  // namespace api
+}  // namespace extensions
