/* Copyright (c) 2020 The Brave Authors. All rights reserved.
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at https://mozilla.org/MPL/2.0/. */

#ifndef BRAVE_COMPONENTS_SYNC_SERVICE_BRAVE_SYNC_SERVICE_IMPL_H_
#define BRAVE_COMPONENTS_SYNC_SERVICE_BRAVE_SYNC_SERVICE_IMPL_H_

#include <memory>
#include <string>

#include "base/gtest_prod_util.h"
#include "base/memory/scoped_refptr.h"
#include "base/memory/weak_ptr.h"
#include "base/types/expected.h"
#include "brave/components/brave_sync/brave_sync_prefs.h"
#include "components/prefs/pref_change_registrar.h"
#include "components/sync/engine/sync_protocol_error.h"
#include "components/sync/service/sync_service_impl.h"

namespace syncer {

class BraveSyncAuthManager;
class SyncServiceImplDelegate;
class SyncServiceCrypto;
struct SyncProtocolError;
struct TypeEntitiesCount;

class BraveSyncServiceImpl : public SyncServiceImpl {
 public:
  explicit BraveSyncServiceImpl(
      InitParams init_params,
      std::unique_ptr<SyncServiceImplDelegate> sync_service_impl_delegate,
      os_crypt_async::OSCryptAsync* os_crypt_async);
  ~BraveSyncServiceImpl() override;

  // SyncServiceImpl implementation
  bool IsSetupInProgress() const override;
  void StopAndClear(ResetEngineReason reset_engine_reason) override;
  DataTypeSet GetPreferredDataTypes() const override;

  // SyncEngineHost override.
  void OnEngineInitialized(bool success,
                           bool is_first_time_sync_configure) override;

  // SyncServiceCrypto::Delegate overrides (Sumo: the chain's custom passphrase).
  void CryptoStateChanged() override;
  void CryptoRequiredUserActionChanged() override;


  std::string GetOrCreateSyncCode();
  bool SetSyncCode(const std::string& sync_code);

  // This should only be called by helper function, brave_sync::ResetSync, or by
  // OnDeviceInfoChange internally
  void OnSelfDeviceInfoDeleted(base::OnceClosure cb);

  // These functions are for disabling device_info_observer_ from firing
  // when the device is doing own reset sync operation, to prevent early call
  // of StopAndClear prior to device sends delete record
  void SuspendDeviceObserverForOwnReset();
  void ResumeDeviceObserver();

  void Initialize(DataTypeController::TypeVector controllers) override;
  bool has_encryptor() const;
  bool IsEncryptionAvailable() const;

  enum class GetSeedStatusEnum {
    kEncryptorIsNotSet = 1,
    kDecryptFailed = 2,
  };
  base::expected<std::string, GetSeedStatusEnum> GetSeed() const;

  const brave_sync::Prefs& prefs() const { return brave_sync_prefs_; }
  brave_sync::Prefs& prefs() { return brave_sync_prefs_; }

  void PermanentlyDeleteAccount(
      base::OnceCallback<void(const SyncProtocolError&)> callback);

  void SetJoinChainResultCallback(base::OnceCallback<void(bool)> callback);

  // Sumo: the chain's id at sumo-link (lowercase hex public key; empty without
  // a chain) and the current sync access token (SumoSyncNotifier's long poll).
  std::string GetChainIdForSumo();
  std::string GetAccessTokenForSumo() const;
  // Sumo: "Remove and reset encryption" ran elsewhere and sumo-link handed
  // over the new chain's seed: leave the old chain here (its server data is
  // gone; local data stays) and join the new one, which uploads again. False
  // if |seed| is not valid.
  bool MoveToChainForSumo(const std::string& seed);

  // Calls `StopAndClear` with a specific listed reason, as the overriden
  // function cannot be called from outside this class' scope.
  void StopAndClearWithShutdownReason();
  void StopAndClearWithResetLocalDataReason();

  // Returns the original encryptor
  scoped_refptr<os_crypt_async::Encryptor> SetEncryptorForTesting(
      scoped_refptr<os_crypt_async::Encryptor> encryptor_for_tests);
  void ResetEncryptorForTesting();
  void RemoveAllPrefsChangeRegistrarForTesting();
  SyncServiceCrypto* GetCryptoForTesting();
  bool SetSeedForTesting(const std::string& seed);
  DataTypeManager* GetDataTypeManagerForTesting();
  void SetInitializingForTesting();

 private:
  friend class BraveSyncServiceImplGACookiesTest;
  friend class BraveSyncServiceImplTest;
  FRIEND_TEST_ALL_PREFIXES(BraveSyncServiceImplTest, OnAccountDeleted_Success);
  FRIEND_TEST_ALL_PREFIXES(BraveSyncServiceImplTest,
                           OnAccountDeleted_FailureAndRetry);
  FRIEND_TEST_ALL_PREFIXES(BraveSyncServiceImplTest, JoinActiveOrNewChain);
  FRIEND_TEST_ALL_PREFIXES(BraveSyncServiceImplTest, JoinDeletedChain);
  FRIEND_TEST_ALL_PREFIXES(BraveSyncServiceImplTest, HistoryPreconditions);
  FRIEND_TEST_ALL_PREFIXES(BraveSyncServiceImplTest,
                           P3aForHistoryThroughDelegate);

  BraveSyncAuthManager* GetBraveSyncAuthManager();
  void JoinChainForSumo(const std::string& seed);

  void OnBraveSyncPrefsChanged(const std::string& path);

  void OnOsCryptAsyncReady(scoped_refptr<os_crypt_async::Encryptor> encryptor);
  void OnEncryptorReady();

  void PermanentlyDeleteAccountImpl(
      const int current_attempt,
      base::OnceCallback<void(const SyncProtocolError&)> callback);

  void OnAccountDeleted(
      const int current_attempt,
      base::OnceCallback<void(const SyncProtocolError&)> callback,
      const SyncProtocolError&);

  std::unique_ptr<SyncEngine> ResetEngine(
      ResetEngineReason reset_reason) override;

  void LocalDeviceAppeared();

  // Sumo: every chain is end-to-end encrypted with its seed as Chromium's
  // custom passphrase. Brave sets it from its settings page; Sumo's sync UI
  // is the agent extension, so the service applies it itself, on every crypto
  // change (as Brave's Android sync worker does): the seed decrypts a chain
  // that needs it (a device that joins, or one a reset moved), else encrypts
  // a chain not yet encrypted with it.
  void PostApplySumoChainPassphrase();
  void ApplySumoChainPassphrase();
  // The chain this device has set the custom passphrase on, so it is set once
  // per chain while the engine catches up with the new passphrase type.
  std::string sumo_encrypted_chain_;


  // IdentityManager::Observer implementation.
  // Override with an empty implementation.
  // We need this to avoid device cache guid regeneration once any Google
  // Account cookie gets deleted, for example when user signs out from GMail
  void OnAccountsCookieDeletedByUserAction() override;
  void OnAccountsInCookieUpdated(
      const signin::AccountsInCookieJarInfo& accounts_in_cookie_jar_info,
      const GoogleServiceAuthError& error) override;
  void OnPrimaryAccountChanged(
      const signin::PrimaryAccountChangeEvent& event_details) override;

  bool SetSeed(const std::string& seed);

#if BUILDFLAG(IS_ANDROID)
  void MaybeAndroidSyncEverythingIfRequired();
#endif

  brave_sync::Prefs brave_sync_prefs_;

  PrefChangeRegistrar brave_sync_prefs_change_registrar_;


  // This is set to true between |PermanentlyDeleteAccount| succeeded call and
  // new sync chain setup or browser exit. This is used to avoid show the
  // infobar to ourselves, because we know what we have done
  bool initiated_delete_account_ = false;

  // This flag is used to detect the case when we are trying to connect
  // deleted sync chain. It is true between SetSyncCode and LocalDeviceAppeared.
  bool initiated_join_chain_ = false;

  // This flag is used to separate cases of normal leave the chain procedure and
  // delete account case. When it's a normal leave procedure, we must not call
  // BraveSyncServiceImpl::StopAndClear from BraveSyncServiceImpl::ResetEngine
  bool initiated_self_device_info_deleted_ = false;


  // This flag is set to true during BraveSyncServiceImpl::Initialize call. The
  // reason is that upstream SyncServiceImpl::Initialize() can invoke
  // StopAndClear, but we don't want to invoke AddLeaveChainDetail in that case
  bool is_initializing_ = false;

  scoped_refptr<os_crypt_async::Encryptor> encryptor_;

  std::unique_ptr<SyncServiceImplDelegate> sync_service_impl_delegate_;
  base::OnceCallback<void(bool)> join_chain_result_callback_;
  base::WeakPtrFactory<BraveSyncServiceImpl> weak_ptr_factory_;

  BraveSyncServiceImpl(const BraveSyncServiceImpl&) = delete;
  BraveSyncServiceImpl& operator=(const BraveSyncServiceImpl&) = delete;
};

}  // namespace syncer

#endif  // BRAVE_COMPONENTS_SYNC_SERVICE_BRAVE_SYNC_SERVICE_IMPL_H_
