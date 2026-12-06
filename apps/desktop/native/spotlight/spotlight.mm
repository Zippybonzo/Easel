// Core Spotlight for Easel Desktop: puts Easel's pages in Spotlight's results, as the app's
// own items, so choosing one opens the app (main process: continue-activity with
// CSSearchableItemActionType). Plain Node-API, so it builds against any Electron's headers.
//
//   index([{ id, title, description?, keywords?, domain }]) -> Promise<void>
//   remove([id, ...]) -> Promise<void>
//   removeDomains([domain, ...]) -> Promise<void>
//   removeAll() -> Promise<void>
//   available() -> boolean
//
// Built for arm64 and x86_64 and joined with lipo by scripts/build-spotlight.mjs.

#import <CoreSpotlight/CoreSpotlight.h>
#import <Foundation/Foundation.h>
#include <node_api.h>

#include <string>
#include <vector>

namespace {

#define CHECK(call)                                                   \
  do {                                                                \
    if ((call) != napi_ok) {                                          \
      napi_throw_error(env, nullptr, "spotlight: Node-API call failed"); \
      return nullptr;                                                 \
    }                                                                 \
  } while (0)

bool ReadString(napi_env env, napi_value value, std::string* out) {
  napi_valuetype type;
  if (napi_typeof(env, value, &type) != napi_ok || type != napi_string) return false;
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) return false;
  std::string buffer(length + 1, '\0');
  if (napi_get_value_string_utf8(env, value, &buffer[0], length + 1, &length) != napi_ok)
    return false;
  buffer.resize(length);
  *out = buffer;
  return true;
}

NSString* Ns(const std::string& text) {
  return [[NSString alloc] initWithBytes:text.data()
                                  length:text.size()
                                encoding:NSUTF8StringEncoding];
}

bool ReadProperty(napi_env env, napi_value object, const char* key, std::string* out) {
  bool has = false;
  if (napi_has_named_property(env, object, key, &has) != napi_ok || !has) return false;
  napi_value value;
  if (napi_get_named_property(env, object, key, &value) != napi_ok) return false;
  return ReadString(env, value, out);
}

bool ReadStrings(napi_env env, napi_value array, std::vector<std::string>* out) {
  bool isArray = false;
  if (napi_is_array(env, array, &isArray) != napi_ok || !isArray) return false;
  uint32_t length = 0;
  napi_get_array_length(env, array, &length);
  for (uint32_t i = 0; i < length; i++) {
    napi_value item;
    std::string text;
    if (napi_get_element(env, array, i, &item) == napi_ok && ReadString(env, item, &text))
      out->push_back(text);
  }
  return true;
}

// A promise, and a thread-safe way to settle it from Core Spotlight's completion handler,
// which runs on a queue of its own.
struct Pending {
  napi_deferred deferred;
  napi_threadsafe_function settle;
  std::string error;
};

void Settle(napi_env env, napi_value, void*, void* data) {
  Pending* pending = static_cast<Pending*>(data);
  if (env != nullptr) {
    if (pending->error.empty()) {
      napi_value undefined;
      napi_get_undefined(env, &undefined);
      napi_resolve_deferred(env, pending->deferred, undefined);
    } else {
      napi_value message, error;
      napi_create_string_utf8(env, pending->error.c_str(), pending->error.size(), &message);
      napi_create_error(env, nullptr, message, &error);
      napi_reject_deferred(env, pending->deferred, error);
    }
  }
  napi_release_threadsafe_function(pending->settle, napi_tsfn_release);
  delete pending;
}

napi_value Begin(napi_env env, Pending** out) {
  napi_value promise, name;
  Pending* pending = new Pending();
  if (napi_create_promise(env, &pending->deferred, &promise) != napi_ok) {
    delete pending;
    return nullptr;
  }
  napi_create_string_utf8(env, "spotlight", NAPI_AUTO_LENGTH, &name);
  napi_create_threadsafe_function(env, nullptr, nullptr, name, 0, 1, nullptr, nullptr, nullptr,
                                  Settle, &pending->settle);
  *out = pending;
  return promise;
}

void (^Completion(Pending* pending))(NSError*) {
  return ^(NSError* error) {
    if (error != nil) pending->error = error.localizedDescription.UTF8String ?: "failed";
    napi_call_threadsafe_function(pending->settle, pending, napi_tsfn_blocking);
  };
}

napi_value Index(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  CHECK(napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr));
  bool isArray = false;
  if (argc < 1 || napi_is_array(env, argv[0], &isArray) != napi_ok || !isArray) {
    napi_throw_type_error(env, nullptr, "index() takes an array of items");
    return nullptr;
  }
  uint32_t length = 0;
  napi_get_array_length(env, argv[0], &length);

  NSMutableArray<CSSearchableItem*>* items = [NSMutableArray arrayWithCapacity:length];
  for (uint32_t i = 0; i < length; i++) {
    napi_value entry;
    if (napi_get_element(env, argv[0], i, &entry) != napi_ok) continue;
    std::string id, title, description, domain;
    if (!ReadProperty(env, entry, "id", &id) || !ReadProperty(env, entry, "title", &title))
      continue;
    ReadProperty(env, entry, "description", &description);
    ReadProperty(env, entry, "domain", &domain);
    std::vector<std::string> keywords;
    bool hasKeywords = false;
    napi_has_named_property(env, entry, "keywords", &hasKeywords);
    if (hasKeywords) {
      napi_value list;
      if (napi_get_named_property(env, entry, "keywords", &list) == napi_ok)
        ReadStrings(env, list, &keywords);
    }

#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    CSSearchableItemAttributeSet* attributes =
        [[CSSearchableItemAttributeSet alloc] initWithItemContentType:@"public.text"];
#pragma clang diagnostic pop
    attributes.title = Ns(title);
    attributes.displayName = Ns(title);
    if (!description.empty()) attributes.contentDescription = Ns(description);
    if (!keywords.empty()) {
      NSMutableArray<NSString*>* words = [NSMutableArray arrayWithCapacity:keywords.size()];
      for (const std::string& word : keywords) [words addObject:Ns(word)];
      attributes.keywords = words;
    }
    CSSearchableItem* item =
        [[CSSearchableItem alloc] initWithUniqueIdentifier:Ns(id)
                                          domainIdentifier:domain.empty() ? nil : Ns(domain)
                                              attributeSet:attributes];
    // Refreshed on every sync; this only matters if the app stops running for good.
    item.expirationDate = [NSDate dateWithTimeIntervalSinceNow:60 * 24 * 60 * 60];
    [items addObject:item];
  }

  Pending* pending = nullptr;
  napi_value promise = Begin(env, &pending);
  if (promise == nullptr) return nullptr;
  [[CSSearchableIndex defaultSearchableIndex] indexSearchableItems:items
                                                 completionHandler:Completion(pending)];
  return promise;
}

napi_value RemoveWith(napi_env env, napi_callback_info info, bool domains) {
  size_t argc = 1;
  napi_value argv[1];
  CHECK(napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr));
  std::vector<std::string> ids;
  if (argc < 1 || !ReadStrings(env, argv[0], &ids)) {
    napi_throw_type_error(env, nullptr, "takes an array of strings");
    return nullptr;
  }
  NSMutableArray<NSString*>* list = [NSMutableArray arrayWithCapacity:ids.size()];
  for (const std::string& id : ids) [list addObject:Ns(id)];
  Pending* pending = nullptr;
  napi_value promise = Begin(env, &pending);
  if (promise == nullptr) return nullptr;
  CSSearchableIndex* index = [CSSearchableIndex defaultSearchableIndex];
  if (domains)
    [index deleteSearchableItemsWithDomainIdentifiers:list completionHandler:Completion(pending)];
  else
    [index deleteSearchableItemsWithIdentifiers:list completionHandler:Completion(pending)];
  return promise;
}

napi_value Remove(napi_env env, napi_callback_info info) { return RemoveWith(env, info, false); }
napi_value RemoveDomains(napi_env env, napi_callback_info info) {
  return RemoveWith(env, info, true);
}

napi_value RemoveAll(napi_env env, napi_callback_info) {
  Pending* pending = nullptr;
  napi_value promise = Begin(env, &pending);
  if (promise == nullptr) return nullptr;
  [[CSSearchableIndex defaultSearchableIndex]
      deleteAllSearchableItemsWithCompletionHandler:Completion(pending)];
  return promise;
}

napi_value Available(napi_env env, napi_callback_info) {
  napi_value result;
  napi_get_boolean(env, [CSSearchableIndex isIndexingAvailable], &result);
  return result;
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
      {"index", nullptr, Index, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"remove", nullptr, Remove, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"removeDomains", nullptr, RemoveDomains, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"removeAll", nullptr, RemoveAll, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"available", nullptr, Available, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
