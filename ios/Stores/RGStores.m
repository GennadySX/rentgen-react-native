#import "RGStores.h"
#import <sqlite3.h>

static NSError *RGError(NSString *message) {
  return [NSError errorWithDomain:@"rentgen" code:1 userInfo:@{NSLocalizedDescriptionKey: message}];
}

static NSString *RGText(id value) {
  if ([value isKindOfClass:[NSString class]]) return value;
  if ([value isKindOfClass:[NSNumber class]]) return [value stringValue];
  if ([value isKindOfClass:[NSDate class]]) return [NSString stringWithFormat:@"%.0f", [value timeIntervalSince1970] * 1000];
  if ([value isKindOfClass:[NSData class]]) {
    NSString *text = [[NSString alloc] initWithData:value encoding:NSUTF8StringEncoding];
    return text ?: [NSString stringWithFormat:@"<%lu bytes>", (unsigned long)[value length]];
  }
  if ([NSJSONSerialization isValidJSONObject:value]) {
    NSData *data = [NSJSONSerialization dataWithJSONObject:value options:NSJSONWritingSortedKeys error:nil];
    NSString *text = data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
    if (text) return text;
  }
  return [value description];
}

@implementation RGStores

- (NSArray<NSDictionary *> *)listWithSuites:(NSArray<NSString *> *)suites {
  NSMutableArray *out = [NSMutableArray arrayWithObject:@{@"id": @"defaults", @"name": @"UserDefaults", @"readOnly": @NO}];
  for (NSString *suite in suites) {
    [out addObject:@{@"id": [@"defaults:" stringByAppendingString:suite], @"name": suite, @"readOnly": @NO}];
  }
  return out;
}

- (nullable NSUserDefaults *)defaults:(NSString *)storeId domain:(NSString *_Nullable *_Nullable)domain error:(NSError **)error {
  if ([storeId isEqualToString:@"defaults"]) {
    if (domain) *domain = [NSBundle mainBundle].bundleIdentifier;
    return [NSUserDefaults standardUserDefaults];
  }
  if ([storeId hasPrefix:@"defaults:"]) {
    NSString *suite = [storeId substringFromIndex:9];
    NSUserDefaults *defaults = [[NSUserDefaults alloc] initWithSuiteName:suite];
    if (defaults) {
      if (domain) *domain = suite;
      return defaults;
    }
  }
  if (error) *error = RGError([@"Unknown storage " stringByAppendingString:storeId]);
  return nil;
}

- (nullable NSDictionary<NSString *, NSString *> *)read:(NSString *)storeId error:(NSError **)error {
  NSString *domain = nil;
  NSUserDefaults *defaults = [self defaults:storeId domain:&domain error:error];
  if (!defaults) return nil;
  NSDictionary *values = domain ? [defaults persistentDomainForName:domain] : nil;
  if (values.count == 0 && ![storeId isEqualToString:@"defaults"]) {
    NSMutableDictionary *all = [[defaults dictionaryRepresentation] mutableCopy];
    NSUserDefaults *standard = [NSUserDefaults standardUserDefaults];
    NSDictionary *global = [standard persistentDomainForName:NSGlobalDomain] ?: @{};
    NSDictionary *registered = [standard volatileDomainForName:NSRegistrationDomain] ?: @{};
    NSDictionary *app = [standard persistentDomainForName:[NSBundle mainBundle].bundleIdentifier ?: @""] ?: @{};
    for (NSString *key in all.allKeys) {
      if (global[key] || registered[key] || (app[key] && [app[key] isEqual:all[key]])) [all removeObjectForKey:key];
    }
    values = all;
  }
  NSMutableDictionary *out = [NSMutableDictionary new];
  [values enumerateKeysAndObjectsUsingBlock:^(id key, id value, BOOL *stop) {
    out[[key description]] = RGText(value);
  }];
  return out;
}

- (BOOL)set:(NSString *)storeId key:(NSString *)key value:(NSString *)value error:(NSError **)error {
  NSUserDefaults *defaults = [self defaults:storeId domain:nil error:error];
  if (!defaults) return NO;
  id existing = [defaults objectForKey:key];
  id parsed = nil;
  NSData *data = [value dataUsingEncoding:NSUTF8StringEncoding];
  if (data && ![existing isKindOfClass:[NSString class]]) {
    parsed = [NSJSONSerialization JSONObjectWithData:data options:NSJSONReadingFragmentsAllowed error:nil];
    if ([parsed isKindOfClass:[NSNull class]]) parsed = nil;
  }
  [defaults setObject:parsed ?: value forKey:key];
  return YES;
}

- (BOOL)remove:(NSString *)storeId key:(NSString *)key error:(NSError **)error {
  NSUserDefaults *defaults = [self defaults:storeId domain:nil error:error];
  if (!defaults) return NO;
  [defaults removeObjectForKey:key];
  return YES;
}

@end

@implementation RGSQLiteFiles

static BOOL RGIsSQLite(NSString *path) {
  NSFileHandle *handle = [NSFileHandle fileHandleForReadingAtPath:path];
  if (!handle) return NO;
  NSData *header = [handle readDataOfLength:16];
  [handle closeFile];
  return [header isEqualToData:[NSData dataWithBytes:"SQLite format 3\0" length:16]];
}

- (NSArray<NSDictionary *> *)list {
  NSFileManager *fm = [NSFileManager defaultManager];
  NSMutableArray<NSURL *> *roots = [NSMutableArray new];
  for (NSNumber *dir in @[@(NSApplicationSupportDirectory), @(NSDocumentDirectory), @(NSLibraryDirectory)]) {
    NSURL *url = [fm URLsForDirectory:dir.unsignedIntegerValue inDomains:NSUserDomainMask].firstObject;
    if (url) [roots addObject:url];
  }
  NSMutableSet *seen = [NSMutableSet new];
  NSMutableArray *found = [NSMutableArray new];
  for (NSURL *root in roots) {
    NSDirectoryEnumerator *walker = [fm enumeratorAtURL:root
                             includingPropertiesForKeys:@[NSURLIsRegularFileKey]
                                                options:NSDirectoryEnumerationSkipsHiddenFiles | NSDirectoryEnumerationSkipsPackageDescendants
                                           errorHandler:nil];
    for (NSURL *url in walker) {
      if (walker.level > 4) { [walker skipDescendants]; continue; }
      NSArray *parts = url.pathComponents;
      if ([parts containsObject:@"Caches"] || [parts containsObject:@"Preferences"]) continue;
      NSString *name = url.lastPathComponent;
      if ([name hasSuffix:@"-wal"] || [name hasSuffix:@"-shm"] || [name hasSuffix:@"-journal"]) continue;
      NSNumber *regular = nil;
      [url getResourceValue:&regular forKey:NSURLIsRegularFileKey error:nil];
      if (!regular.boolValue) continue;
      NSString *path = url.URLByResolvingSymlinksInPath.path;
      if ([seen containsObject:path] || !RGIsSQLite(path)) continue;
      [seen addObject:path];
      [found addObject:@{@"name": name, @"path": path}];
    }
  }
  NSCountedSet *names = [NSCountedSet new];
  for (NSDictionary *item in found) [names addObject:item[@"name"]];
  NSMutableArray *out = [NSMutableArray new];
  for (NSDictionary *item in found) {
    NSString *name = item[@"name"];
    if ([names countForObject:name] > 1) {
      name = [[[item[@"path"] stringByDeletingLastPathComponent] lastPathComponent] stringByAppendingFormat:@"/%@", name];
    }
    [out addObject:@{@"name": name, @"path": item[@"path"]}];
  }
  [out sortUsingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) { return [a[@"name"] compare:b[@"name"]]; }];
  return out;
}

static id RGValue(sqlite3_stmt *statement, int i) {
  switch (sqlite3_column_type(statement, i)) {
    case SQLITE_INTEGER: return @(sqlite3_column_int64(statement, i));
    case SQLITE_FLOAT: return @(sqlite3_column_double(statement, i));
    case SQLITE_TEXT: {
      const unsigned char *text = sqlite3_column_text(statement, i);
      return text ? [NSString stringWithUTF8String:(const char *)text] ?: @"" : @"";
    }
    case SQLITE_BLOB: {
      int size = sqlite3_column_bytes(statement, i);
      const unsigned char *bytes = sqlite3_column_blob(statement, i);
      if (size > 64 || !bytes) return [NSString stringWithFormat:@"<%d bytes>", size];
      NSMutableString *hex = [NSMutableString stringWithString:@"x'"];
      for (int b = 0; b < size; b++) [hex appendFormat:@"%02x", bytes[b]];
      [hex appendString:@"'"];
      return hex;
    }
    default: return [NSNull null];
  }
}

- (nullable NSDictionary *)query:(NSString *)path sql:(NSString *)sql limit:(NSUInteger)limit error:(NSError **)error {
  if (![[NSFileManager defaultManager] fileExistsAtPath:path]) {
    if (error) *error = RGError([@"No database file at " stringByAppendingString:path]);
    return nil;
  }
  sqlite3 *db = NULL;
  if (sqlite3_open_v2(path.UTF8String, &db, SQLITE_OPEN_READWRITE | SQLITE_OPEN_FULLMUTEX, NULL) != SQLITE_OK) {
    if (error) *error = RGError(db ? [NSString stringWithUTF8String:sqlite3_errmsg(db)] : @"cannot open");
    if (db) sqlite3_close_v2(db);
    return nil;
  }
  sqlite3_busy_timeout(db, 3000);
  NSArray *columns = @[];
  NSMutableArray *rows = [NSMutableArray new];
  NSUInteger total = 0;
  BOOL producedRows = NO;
  int changes = 0;
  NSData *bytes = [[sql stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]] dataUsingEncoding:NSUTF8StringEncoding];
  NSMutableData *buffer = [bytes mutableCopy];
  [buffer appendBytes:"\0" length:1];
  const char *cursor = buffer.bytes;
  NSString *failure = nil;
  while (cursor && *cursor) {
    sqlite3_stmt *statement = NULL;
    const char *tail = NULL;
    if (sqlite3_prepare_v2(db, cursor, -1, &statement, &tail) != SQLITE_OK) {
      failure = [NSString stringWithUTF8String:sqlite3_errmsg(db)];
      break;
    }
    cursor = tail;
    while (cursor && (*cursor == ' ' || *cursor == '\n' || *cursor == '\r' || *cursor == '\t' || *cursor == ';')) cursor++;
    if (!statement) continue;
    int count = sqlite3_column_count(statement);
    NSMutableArray *stepColumns = [NSMutableArray new];
    for (int i = 0; i < count; i++) [stepColumns addObject:[NSString stringWithUTF8String:sqlite3_column_name(statement, i)] ?: @""];
    NSMutableArray *stepRows = [NSMutableArray new];
    NSUInteger stepTotal = 0;
    int step;
    while ((step = sqlite3_step(statement)) == SQLITE_ROW) {
      stepTotal++;
      if (stepRows.count < limit) {
        NSMutableArray *row = [NSMutableArray arrayWithCapacity:count];
        for (int i = 0; i < count; i++) [row addObject:RGValue(statement, i)];
        [stepRows addObject:row];
      }
    }
    if (step != SQLITE_DONE) failure = [NSString stringWithUTF8String:sqlite3_errmsg(db)];
    sqlite3_finalize(statement);
    if (failure) break;
    if (count > 0) {
      columns = stepColumns;
      rows = stepRows;
      total = stepTotal;
      producedRows = YES;
    } else {
      changes = sqlite3_changes(db);
    }
  }
  long long lastId = sqlite3_last_insert_rowid(db);
  sqlite3_close_v2(db);
  if (failure) {
    if (error) *error = RGError(failure);
    return nil;
  }
  if (!producedRows) return @{@"columns": @[@"changes", @"lastInsertRowId"], @"rows": @[@[@(changes), @(lastId)]], @"total": @1};
  return @{@"columns": columns, @"rows": rows, @"total": @(total)};
}

@end
