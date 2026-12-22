// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/ui/sumo_link/sumo_tray_host.h"

#include <optional>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/memory/scoped_refptr.h"
#include "base/memory/weak_ptr.h"
#include "base/strings/string_number_conversions.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "components/dbus/thread_linux/dbus_thread_linux.h"
#include "components/dbus/utils/call_method.h"
#include "components/dbus/utils/name_has_owner.h"
#include "components/dbus/utils/variant.h"
#include "dbus/bus.h"
#include "dbus/message.h"
#include "dbus/object_path.h"
#include "dbus/object_proxy.h"
#include "ui/base/ozone_buildflags.h"
#include "ui/ozone/public/ozone_platform.h"

#if BUILDFLAG(SUPPORTS_OZONE_X11)
#include "ui/gfx/x/atom_cache.h"
#include "ui/gfx/x/connection.h"
#include "ui/gfx/x/xproto.h"
#endif

namespace sumo_link_tray {

namespace {

// What Chromium's own icon asks (status_icon_linux_dbus.cc).
constexpr char kWatcher[] = "org.kde.StatusNotifierWatcher";
constexpr char kWatcherPath[] = "/StatusNotifierWatcher";
constexpr char kHostRegistered[] = "IsStatusNotifierHostRegistered";

// The answer takes milliseconds; a desktop that hangs has no tray to show.
constexpr base::TimeDelta kTimeout = base::Seconds(3);

bool HasX11Tray() {
#if BUILDFLAG(SUPPORTS_OZONE_X11)
  if (!ui::OzonePlatform::GetInstance()
           ->GetPlatformRuntimeProperties()
           .supports_system_tray_windowing) {
    return false;  // Wayland, headless
  }
  auto* connection = x11::Connection::Get();
  const std::string tray = "_NET_SYSTEM_TRAY_S" +
                           base::NumberToString(connection->DefaultScreenId());
  auto reply =
      connection->GetSelectionOwner({connection->GetAtom(tray.c_str())}).Sync();
  return reply && reply->owner != x11::Window::None;
#else
  return false;
#endif
}

// One question to the desktop. It deletes itself with its answer.
class TrayHostCheck {
 public:
  explicit TrayHostCheck(base::OnceCallback<void(bool)> callback)
      : callback_(std::move(callback)),
        bus_(dbus_thread_linux::GetSharedSessionBus()) {
    timeout_.Start(FROM_HERE, kTimeout,
                   base::BindOnce(&TrayHostCheck::Answer,
                                  base::Unretained(this), false));
    dbus_utils::NameHasOwner(bus_.get(), kWatcher,
                             base::BindOnce(&TrayHostCheck::OnWatcher,
                                            weak_factory_.GetWeakPtr()));
  }
  TrayHostCheck(const TrayHostCheck&) = delete;
  TrayHostCheck& operator=(const TrayHostCheck&) = delete;

 private:
  ~TrayHostCheck() = default;

  void OnWatcher(std::optional<bool> has_owner) {
    if (!has_owner.value_or(false)) {
      Answer(false);
      return;
    }
    dbus_utils::CallMethod<"ss", "v">(
        bus_->GetObjectProxy(kWatcher, dbus::ObjectPath(kWatcherPath)),
        DBUS_INTERFACE_PROPERTIES, "Get",
        base::BindOnce(&TrayHostCheck::OnHost, weak_factory_.GetWeakPtr()),
        kWatcher, kHostRegistered);
  }

  void OnHost(dbus_utils::CallMethodResultSig<"v"> response) {
    std::optional<bool> registered;
    if (response.has_value()) {
      registered = std::move(std::get<0>(*response)).Take<bool>();
    }
    Answer(registered.value_or(false));
  }

  void Answer(bool has_dbus_tray) {
    base::OnceCallback<void(bool)> callback = std::move(callback_);
    delete this;
    std::move(callback).Run(has_dbus_tray || HasX11Tray());
  }

  base::OnceCallback<void(bool)> callback_;
  const scoped_refptr<dbus::Bus> bus_;
  base::OneShotTimer timeout_;
  base::WeakPtrFactory<TrayHostCheck> weak_factory_{this};
};

}  // namespace

void CheckTrayHost(base::OnceCallback<void(bool has_tray)> callback) {
  new TrayHostCheck(std::move(callback));
}

}  // namespace sumo_link_tray
