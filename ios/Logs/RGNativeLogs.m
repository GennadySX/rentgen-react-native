#import "RGNativeLogs.h"
#import <OSLog/OSLog.h>

static NSString *RGLevelName(OSLogEntryLogLevel level) {
  switch (level) {
    case OSLogEntryLogLevelDebug: return @"debug";
    case OSLogEntryLogLevelInfo: return @"info";
    case OSLogEntryLogLevelNotice: return @"log";
    case OSLogEntryLogLevelError: return @"error";
    case OSLogEntryLogLevelFault: return @"fault";
    default: return @"log";
  }
}

NSArray<NSDictionary *> *RGReadNativeLogs(double sinceMs, NSUInteger limit, NSError **error) {
  if (@available(iOS 15.0, *)) {
    OSLogStore *store = [OSLogStore storeWithScope:OSLogStoreCurrentProcessIdentifier error:error];
    if (!store) return nil;
    NSDate *since = [NSDate dateWithTimeIntervalSince1970:sinceMs / 1000.0];
    OSLogPosition *position = [store positionWithDate:since];
    OSLogEnumerator *entries = [store entriesEnumeratorWithOptions:0 position:position predicate:nil error:error];
    if (!entries) return nil;
    NSMutableArray *out = [NSMutableArray new];
    for (OSLogEntry *entry in entries) {
      if (![entry isKindOfClass:[OSLogEntryLog class]]) continue;
      double ts = entry.date.timeIntervalSince1970 * 1000.0;
      if (ts < sinceMs) continue;
      OSLogEntryLog *log = (OSLogEntryLog *)entry;
      NSString *tag = log.category.length ? log.category : (log.subsystem.length ? log.subsystem : log.sender);
      [out addObject:@{ @"ts" : @(ts), @"level" : RGLevelName(log.level), @"tag" : tag ?: @"", @"msg" : log.composedMessage ?: @"" }];
      if (out.count > limit) [out removeObjectAtIndex:0];
    }
    return out;
  }
  if (error) *error = [NSError errorWithDomain:@"rentgen" code:1 userInfo:@{ NSLocalizedDescriptionKey : @"Native logs need iOS 15 or newer" }];
  return nil;
}
