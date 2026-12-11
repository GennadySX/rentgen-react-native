#import "RGCacheInspector.h"
#import "RGFileKind.h"

static const NSUInteger RGSniffLimit = 3000;

@implementation RGCacheInspector

- (NSArray<NSDictionary *> *)roots {
  NSMutableArray *roots = [NSMutableArray new];
  NSURL *caches = [[NSFileManager defaultManager] URLsForDirectory:NSCachesDirectory inDomains:NSUserDomainMask].firstObject;
  if (caches) [roots addObject:@{@"id": @"caches", @"name": @"Library/Caches", @"url": caches}];
  NSURL *tmp = [NSURL fileURLWithPath:NSTemporaryDirectory() isDirectory:YES];
  if (tmp) [roots addObject:@{@"id": @"tmp", @"name": @"tmp", @"url": tmp}];
  return roots;
}

- (NSURL *)rootURL:(NSString *)rootID {
  for (NSDictionary *root in [self roots]) {
    if ([root[@"id"] isEqualToString:rootID]) return root[@"url"];
  }
  return nil;
}

- (NSURL *)resolveRoot:(NSString *)rootID path:(NSString *)path {
  NSURL *base = [[self rootURL:rootID] URLByStandardizingPath];
  if (!base || path.length == 0) return nil;
  NSURL *url = [[base URLByAppendingPathComponent:path] URLByStandardizingPath];
  NSString *prefix = [base.path stringByAppendingString:@"/"];
  return [url.path hasPrefix:prefix] ? url : nil;
}

- (NSDictionary *)listWithLimit:(NSUInteger)limit {
  NSMutableArray *entries = [NSMutableArray new];
  NSMutableArray *rootsOut = [NSMutableArray new];
  NSArray *keys = @[NSURLIsRegularFileKey, NSURLFileSizeKey, NSURLContentModificationDateKey];
  for (NSDictionary *root in [self roots]) {
    NSURL *base = [root[@"url"] URLByStandardizingPath];
    unsigned long long total = 0;
    NSUInteger count = 0;
    NSDirectoryEnumerator *walker = [[NSFileManager defaultManager] enumeratorAtURL:base includingPropertiesForKeys:keys options:0 errorHandler:^BOOL(NSURL *url, NSError *error) {
      return YES;
    }];
    NSUInteger baseLength = base.path.length + 1;
    for (NSURL *raw in walker) {
      NSURL *url = [raw URLByStandardizingPath];
      NSDictionary *values = [url resourceValuesForKeys:keys error:nil];
      if (![values[NSURLIsRegularFileKey] boolValue]) continue;
      unsigned long long size = [values[NSURLFileSizeKey] unsignedLongLongValue];
      total += size;
      count++;
      NSString *relative = url.path.length > baseLength ? [url.path substringFromIndex:baseLength] : url.lastPathComponent;
      NSDate *modified = values[NSURLContentModificationDateKey];
      [entries addObject:@{
        @"root": root[@"id"],
        @"url": url,
        @"path": relative,
        @"size": @(size),
        @"mtime": @(modified ? modified.timeIntervalSince1970 * 1000.0 : 0),
      }];
    }
    [rootsOut addObject:@{@"id": root[@"id"], @"name": root[@"name"], @"path": base.path, @"size": @(total), @"count": @(count)}];
  }
  [entries sortUsingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) {
    return [b[@"size"] compare:a[@"size"]];
  }];
  NSMutableArray *files = [NSMutableArray new];
  NSUInteger take = MIN(limit, entries.count);
  for (NSUInteger i = 0; i < take; i++) {
    NSDictionary *entry = entries[i];
    [files addObject:@{
      @"root": entry[@"root"],
      @"path": entry[@"path"],
      @"size": entry[@"size"],
      @"mtime": entry[@"mtime"],
      @"kind": RGFileKind(entry[@"url"], i < RGSniffLimit),
      @"owner": RGCacheOwner(entry[@"path"]),
    }];
  }
  return @{@"roots": rootsOut, @"files": files, @"total": @(entries.count)};
}

- (NSDictionary *)readRoot:(NSString *)rootID path:(NSString *)path maxBytes:(NSUInteger)maxBytes error:(NSError **)error {
  NSURL *url = [self resolveRoot:rootID path:path];
  NSDictionary *attributes = url ? [[NSFileManager defaultManager] attributesOfItemAtPath:url.path error:nil] : nil;
  if (!attributes || ![attributes[NSFileType] isEqualToString:NSFileTypeRegular]) {
    if (error) *error = [NSError errorWithDomain:@"rentgen" code:1 userInfo:@{NSLocalizedDescriptionKey: @"File is outside the cache or missing"}];
    return nil;
  }
  unsigned long long size = [attributes fileSize];
  NSMutableDictionary *out = [@{@"root": rootID, @"path": path, @"size": @(size), @"mime": RGFileMime(url)} mutableCopy];
  if (size <= maxBytes) {
    NSData *data = [NSData dataWithContentsOfURL:url];
    if (data) out[@"data"] = [data base64EncodedStringWithOptions:0];
  }
  return out;
}

- (BOOL)deleteRoot:(NSString *)rootID path:(NSString *)path {
  NSFileManager *fm = [NSFileManager defaultManager];
  if (path.length == 0) {
    NSURL *base = [self rootURL:rootID];
    if (!base) return NO;
    for (NSURL *child in [fm contentsOfDirectoryAtURL:base includingPropertiesForKeys:nil options:0 error:nil]) {
      [fm removeItemAtURL:child error:nil];
    }
    return YES;
  }
  NSURL *url = [self resolveRoot:rootID path:path];
  return url ? [fm removeItemAtURL:url error:nil] : NO;
}

@end
