// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/installer/sumo_updater/update_package.h"

#include <windows.h>

#include <bcrypt.h>

#include <algorithm>
#include <array>
#include <memory>
#include <utility>
#include <vector>

#include "base/base_paths.h"
#include "base/files/file.h"
#include "base/files/file_util.h"
#include "base/files/memory_mapped_file.h"
#include "base/json/json_reader.h"
#include "base/logging.h"
#include "base/numerics/byte_conversions.h"
#include "base/numerics/safe_conversions.h"
#include "base/path_service.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/win/registry.h"
#include "chrome/install_static/install_modes.h"
#include "chrome/installer/util/lzma_util.h"
#include "components/zucchini/buffer_view.h"
#include "components/zucchini/patch_reader.h"
#include "components/zucchini/zucchini.h"

namespace sumo_updater {

namespace {

constexpr std::string_view kMagic = "SUMOUPD1";

std::wstring ReadRegistry(const std::wstring& key, const wchar_t* name) {
  std::wstring value;
  base::win::RegKey reg;
  if (reg.Open(HKEY_CURRENT_USER, key.c_str(), KEY_QUERY_VALUE) ==
      ERROR_SUCCESS) {
    reg.ReadValue(name, &value);
  }
  return value;
}

// A size in update.json: over 2 GB it is a double.
std::optional<size_t> FindSize(const base::DictValue& dict,
                               std::string_view key) {
  std::optional<double> size = dict.FindDouble(key);
  if (!size || !base::IsValueInRangeForNumericType<size_t>(*size)) {
    return std::nullopt;
  }
  return base::checked_cast<size_t>(*size);
}

// Maps the installed file `name`, only if it is the one the package was made against. An update
// that still waits for a restart keeps its programs beside the running ones as new_<name>.
std::unique_ptr<base::MemoryMappedFile> MapInstalled(
    const InstalledSumo& installed,
    const std::string& name,
    const std::string& sha256) {
  std::vector<std::string> names = {name};
  if (name.find('/') == std::string::npos) {
    names.insert(names.begin(), "new_" + name);
  }
  for (const std::string& candidate : names) {
    const base::FilePath path =
        installed.dir.AppendASCII(candidate).NormalizePathSeparators();
    auto mapped = std::make_unique<base::MemoryMappedFile>();
    if (base::PathExists(path) && mapped->Initialize(path) &&
        Sha256(mapped->bytes()) == sha256) {
      return mapped;
    }
  }
  LOG(ERROR) << "not the file this update was made for: " << name;
  return nullptr;
}

bool ApplyPatch(base::span<const uint8_t> old_file,
                base::span<const uint8_t> patch,
                base::span<uint8_t> out) {
  std::optional<zucchini::EnsemblePatchReader> reader =
      zucchini::EnsemblePatchReader::Create(zucchini::ConstBufferView(patch));
  return reader && reader->header().new_size == out.size() &&
         zucchini::ApplyBuffer(zucchini::ConstBufferView(old_file), *reader,
                               zucchini::MutableBufferView(out)) ==
             zucchini::status::kStatusSuccess;
}

// One stretch of a file: new bytes, an installed file as it is, or an installed file + a patch.
bool WritePart(const base::DictValue& part,
               const base::FilePath& parts,
               const InstalledSumo& installed,
               base::span<uint8_t> out) {
  base::MemoryMappedFile data;
  if (const std::string* name = part.FindString("data")) {
    if (!data.Initialize(parts.AppendASCII(*name)) ||
        data.bytes().size() != out.size()) {
      LOG(ERROR) << "a part of the package is missing: " << *name;
      return false;
    }
    out.copy_from(data.bytes());
    return true;
  }

  const std::string* old_name = part.FindString("old");
  const std::string* old_sha256 = part.FindString("old_sha256");
  if (!old_name || !old_sha256) {
    return false;
  }
  const std::unique_ptr<base::MemoryMappedFile> old_file =
      MapInstalled(installed, *old_name, *old_sha256);
  if (!old_file) {
    return false;
  }
  const std::string* patch = part.FindString("patch");
  if (!patch) {
    if (old_file->bytes().size() != out.size()) {
      return false;
    }
    out.copy_from(old_file->bytes());
    return true;
  }
  if (!data.Initialize(parts.AppendASCII(*patch)) ||
      !ApplyPatch(old_file->bytes(), data.bytes(), out)) {
    LOG(ERROR) << "the patch didn't apply: " << *old_name;
    return false;
  }
  return true;
}

bool WriteOutput(const base::DictValue& output,
                 const base::FilePath& parts,
                 const InstalledSumo& installed,
                 const base::FilePath& path) {
  const std::optional<size_t> size = FindSize(output, "size");
  const std::string* sha256 = output.FindString("sha256");
  const base::ListValue* list = output.FindList("parts");
  if (!size || !*size || !sha256 || !list) {
    return false;
  }
  // The whole length first: a full disk is an error here, not in the middle of a write.
  base::File file(path, base::File::FLAG_CREATE_ALWAYS | base::File::FLAG_READ |
                            base::File::FLAG_WRITE);
  if (!file.IsValid() || !file.SetLength(base::checked_cast<int64_t>(*size))) {
    LOG(ERROR) << "no room for " << path.value();
    return false;
  }
  base::MemoryMappedFile mapped;
  if (!mapped.Initialize(std::move(file), base::MemoryMappedFile::READ_WRITE)) {
    return false;
  }
  base::span<uint8_t> rest = mapped.mutable_bytes();
  for (const base::Value& value : *list) {
    const base::DictValue* part = value.GetIfDict();
    const std::optional<size_t> part_size =
        part ? FindSize(*part, "size") : std::nullopt;
    if (!part_size || *part_size > rest.size() ||
        !WritePart(*part, parts, installed, rest.first(*part_size))) {
      return false;
    }
    rest = rest.subspan(*part_size);
  }
  if (!rest.empty() || Sha256(mapped.bytes()) != *sha256) {
    LOG(ERROR) << "the rebuilt file is not the release's: " << path.value();
    return false;
  }
  return true;
}

}  // namespace

std::optional<InstalledSumo> FindInstalledSumo() {
  const std::wstring product = install_static::kProductPathName;
  const std::wstring version =
      ReadRegistry(L"Software\\" + product, L"pv");
  const std::wstring dir = ReadRegistry(
      L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\" + product,
      L"InstallLocation");
  if (version.empty() || dir.empty()) {
    return std::nullopt;
  }
  return InstalledSumo{base::WideToUTF8(version), base::FilePath(dir)};
}

std::string Sha256(base::span<const uint8_t> data) {
  std::array<uint8_t, 32> hash;
  if (!base::IsValueInRangeForNumericType<ULONG>(data.size()) ||
      !BCRYPT_SUCCESS(::BCryptHash(
          BCRYPT_SHA256_ALG_HANDLE, nullptr, 0,
          const_cast<uint8_t*>(data.data()), static_cast<ULONG>(data.size()),
          hash.data(), static_cast<ULONG>(hash.size())))) {
    return std::string();
  }
  return base::ToLowerASCII(base::HexEncode(hash));
}

base::span<const uint8_t> FindPayload(base::span<const uint8_t> image) {
  if (image.size() < sizeof(IMAGE_DOS_HEADER)) {
    return {};
  }
  const auto* dos = reinterpret_cast<const IMAGE_DOS_HEADER*>(image.data());
  const size_t nt_offset = static_cast<size_t>(dos->e_lfanew);
  if (dos->e_magic != IMAGE_DOS_SIGNATURE || nt_offset > image.size() ||
      image.size() - nt_offset < sizeof(IMAGE_NT_HEADERS)) {
    return {};
  }
  const auto* nt = reinterpret_cast<const IMAGE_NT_HEADERS*>(
      image.subspan(nt_offset).data());
  const size_t sections_offset = nt_offset +
                                 offsetof(IMAGE_NT_HEADERS, OptionalHeader) +
                                 nt->FileHeader.SizeOfOptionalHeader;
  const size_t sections = nt->FileHeader.NumberOfSections;
  if (nt->Signature != IMAGE_NT_SIGNATURE || sections_offset > image.size() ||
      (image.size() - sections_offset) / sizeof(IMAGE_SECTION_HEADER) <
          sections) {
    return {};
  }
  size_t end = 0;
  for (size_t i = 0; i < sections; ++i) {
    const auto* section = reinterpret_cast<const IMAGE_SECTION_HEADER*>(
        image.subspan(sections_offset + i * sizeof(IMAGE_SECTION_HEADER))
            .data());
    end = std::max(end, size_t{section->PointerToRawData} +
                            section->SizeOfRawData);
  }
  constexpr size_t kHeader = kMagic.size() + sizeof(uint64_t);
  if (end > image.size() || image.size() - end < kHeader) {
    return {};
  }
  base::span<const uint8_t> rest = image.subspan(end);
  if (base::as_string_view(rest.first(kMagic.size())) != kMagic) {
    return {};
  }
  const uint64_t size =
      base::U64FromLittleEndian(rest.subspan<kMagic.size(), 8u>());
  rest = rest.subspan(kHeader);
  return size > rest.size() ? base::span<const uint8_t>()
                            : rest.first(static_cast<size_t>(size));
}

std::optional<base::DictValue> OpenPackage(const base::FilePath& dir) {
  base::FilePath exe;
  base::MemoryMappedFile image;
  if (!base::PathService::Get(base::FILE_EXE, &exe) || !image.Initialize(exe)) {
    return std::nullopt;
  }
  const base::span<const uint8_t> payload = FindPayload(image.bytes());
  std::string json;
  if (payload.empty() || !base::CreateDirectory(dir) ||
      UnPackArchiveBuffer(payload, dir, nullptr) != UNPACK_NO_ERROR ||
      !base::ReadFileToString(dir.Append(L"update.json"), &json)) {
    LOG(ERROR) << "no update inside this program";
    return std::nullopt;
  }
  return base::JSONReader::ReadDict(json, base::JSON_PARSE_RFC);
}

bool Rebuild(const base::DictValue& package,
             const base::FilePath& parts,
             const InstalledSumo& installed,
             const base::FilePath& dir) {
  const base::DictValue* from = package.FindDict("from");
  // Not by path: a version has dots in it.
  const base::DictValue* files = from ? from->FindDict(installed.version) : nullptr;
  const base::DictValue* setup = files ? files->FindDict("setup") : nullptr;
  const base::DictValue* archive = files ? files->FindDict("archive") : nullptr;
  if (!setup || !archive) {
    LOG(ERROR) << "this update has no changes from " << installed.version;
    return false;
  }
  return WriteOutput(*setup, parts, installed, dir.Append(kSetupName)) &&
         WriteOutput(*archive, parts, installed, dir.Append(kArchiveName));
}

}  // namespace sumo_updater
