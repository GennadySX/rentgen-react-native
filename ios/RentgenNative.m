#import "RentgenNative.h"
#import "RGCacheInspector.h"
#import "RGCrash.h"
#import "RGDeviceReport.h"
#import "RGFrameMonitor.h"
#import "RGHighlighter.h"
#import "RGLocation.h"
#import "RGLayoutCapture.h"
#import "RGNativeLogs.h"
#import "RGProcessStats.h"
#import "RGPushDelivery.h"
#import "RGTopics.h"
#import "RGSpeedTest.h"
#import "RGStores.h"
#import "RGViewCounter.h"
#import <Security/Security.h>

@implementation RentgenNative {
  RGFrameMonitor *_frames;
  RGCacheInspector *_cache;
  RGHighlighter *_highlighter;
  RGStores *_stores;
  RGSQLiteFiles *_sqlite;
  RGDeviceReport *_device;
  RGSpeedTest *_speed;
  RGLayoutCapture *_layout;
}

RCT_EXPORT_MODULE(RentgenNative)

static NSString *RGCrashFile(void) {
  NSString *caches = NSSearchPathForDirectoriesInDomains(NSCachesDirectory, NSUserDomainMask, YES).firstObject ?: NSTemporaryDirectory();
  return [caches stringByAppendingPathComponent:@"rentgen-rn-crash.txt"];
}

+ (BOOL)requiresMainQueueSetup {
  return NO;
}

RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(randomBytes:(double)count) {
  NSUInteger size = (NSUInteger)MAX(0, MIN(count, 1024));
  NSMutableData *data = [NSMutableData dataWithLength:size];
  if (size > 0 && SecRandomCopyBytes(kSecRandomDefault, size, data.mutableBytes) != errSecSuccess) return @"";
  return [data base64EncodedStringWithOptions:0];
}

- (instancetype)init {
  if (self = [super init]) {
    _frames = [RGFrameMonitor new];
    _cache = [RGCacheInspector new];
    _highlighter = [RGHighlighter new];
    _stores = [RGStores new];
    _sqlite = [RGSQLiteFiles new];
    _device = [RGDeviceReport new];
    _speed = [RGSpeedTest new];
    _layout = [RGLayoutCapture new];
  }
  return self;
}

- (dispatch_queue_t)methodQueue {
  return dispatch_get_main_queue();
}

- (void)invalidate {
  [_frames stop];
  RGHighlighter *highlighter = _highlighter;
  RGDeviceReport *device = _device;
  dispatch_async(dispatch_get_main_queue(), ^{
    [highlighter hide];
    [device stop];
  });
}

RCT_EXPORT_METHOD(start) {
  [_frames start];
}

RCT_EXPORT_METHOD(stop) {
  [_frames stop];
}

RCT_EXPORT_METHOD(sample:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  NSMutableDictionary *out = [NSMutableDictionary new];
  [out addEntriesFromDictionary:[_frames drain]];
  out[@"maxFps"] = @([UIScreen mainScreen].maximumFramesPerSecond);

  NSUInteger threads = 0;
  double cpu = RGProcessCPU(&threads);
  if (cpu >= 0) out[@"cpu"] = @(cpu);
  out[@"threads"] = @(threads);
  out[@"ramMB"] = @(RGProcessFootprint() / 1048576.0);

  RGViewCount count = RGCountVisibleViews();
  out[@"views"] = @(count.views);
  out[@"layers"] = @(count.layers);
  resolve(out);
}

RCT_EXPORT_METHOD(deviceStart) {
  [_device start];
}

RCT_EXPORT_METHOD(deviceStop) {
  [_device stop];
}

RCT_EXPORT_METHOD(deviceInfo:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  resolve([_device read]);
}

RCT_EXPORT_METHOD(speedMeasure:(NSString *)step resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  [_speed measure:step done:^(NSNumber *value, NSString *error) {
    if (value) resolve(value);
    else reject(@"rentgen", error, nil);
  }];
}

RCT_EXPORT_METHOD(cacheList:(double)limit resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  RGCacheInspector *cache = _cache;
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
    resolve([cache listWithLimit:(NSUInteger)limit]);
  });
}

RCT_EXPORT_METHOD(cacheRead:(NSString *)root path:(NSString *)path maxBytes:(double)maxBytes resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  RGCacheInspector *cache = _cache;
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
    NSError *error = nil;
    NSDictionary *out = [cache readRoot:root path:path maxBytes:(NSUInteger)maxBytes error:&error];
    if (out) resolve(out);
    else reject(@"rentgen", error.localizedDescription, error);
  });
}

RCT_EXPORT_METHOD(cacheDelete:(NSString *)root path:(NSString *)path resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  RGCacheInspector *cache = _cache;
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
    resolve(@([cache deleteRoot:root path:path]));
  });
}

RCT_EXPORT_METHOD(highlight:(double)x y:(double)y width:(double)width height:(double)height) {
  if (width <= 0 || height <= 0) [_highlighter hide];
  else [_highlighter showFrame:CGRectMake(x, y, width, height)];
}

RCT_EXPORT_METHOD(crashInstall) {
  RGCrashInstall(RGCrashFile());
}

RCT_EXPORT_METHOD(crashTake:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
    NSDictionary *report = RGCrashTake(RGCrashFile());
    if (!report || ![NSJSONSerialization isValidJSONObject:report]) {
      resolve(@"[]");
      return;
    }
    NSData *data = [NSJSONSerialization dataWithJSONObject:@[report] options:0 error:nil];
    resolve(data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : @"[]");
  });
}

RCT_EXPORT_METHOD(locationInstall) {
  RGLocationInstall();
}

RCT_EXPORT_METHOD(locationSet:(NSDictionary *)fix resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  resolve(RGLocationSet([fix[@"lat"] doubleValue], [fix[@"lon"] doubleValue], [fix[@"alt"] doubleValue],
                        [fix[@"acc"] doubleValue], [fix[@"speed"] doubleValue], [fix[@"course"] doubleValue]));
}

RCT_EXPORT_METHOD(locationClear:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  RGLocationClear();
  resolve(nil);
}

RCT_EXPORT_METHOD(captureLayout:(NSDictionary *)options resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  [_layout captureWithOptions:options completion:^(NSDictionary *result) {
    resolve(result);
  }];
}

RCT_EXPORT_METHOD(nativeLogs:(double)since limit:(double)limit resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
    NSError *error = nil;
    NSArray *entries = RGReadNativeLogs(since, (NSUInteger)limit, &error);
    if (entries) resolve(entries);
    else reject(@"rentgen", error.localizedDescription ?: @"Native logs are unavailable", error);
  });
}

RCT_EXPORT_METHOD(deliverPush:(NSString *)json resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  NSData *data = [json dataUsingEncoding:NSUTF8StringEncoding];
  id userInfo = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
  if (![userInfo isKindOfClass:[NSDictionary class]]) {
    reject(@"rentgen", @"Push payload is not a JSON object", nil);
    return;
  }
  RGDeliverPush(userInfo, ^(NSString *path, NSError *error) {
    if (path) resolve(path);
    else reject(@"rentgen", error.localizedDescription, error);
  });
}

RCT_EXPORT_METHOD(loadTopics:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  resolve(RGLoadTopics());
}

RCT_EXPORT_METHOD(saveTopics:(NSArray<NSString *> *)topics) {
  RGSaveTopics(topics);
}

RCT_EXPORT_METHOD(firebaseTopic:(BOOL)subscribe topic:(NSString *)topic resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  BOOL called = RGFirebaseTopic(subscribe, topic, ^(NSString *error) {
    if (error) reject(@"rentgen", error, nil);
    else resolve(@YES);
  });
  if (!called) resolve(@NO);
}

RCT_EXPORT_METHOD(storeList:(NSArray *)suites resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  resolve([_stores listWithSuites:suites ?: @[]]);
}

RCT_EXPORT_METHOD(storeRead:(NSString *)storeId resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  NSError *error = nil;
  NSDictionary *out = [_stores read:storeId error:&error];
  if (out) resolve(out);
  else reject(@"rentgen", error.localizedDescription, error);
}

RCT_EXPORT_METHOD(storeSet:(NSString *)storeId key:(NSString *)key value:(NSString *)value resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  NSError *error = nil;
  if ([_stores set:storeId key:key value:value error:&error]) resolve(@YES);
  else reject(@"rentgen", error.localizedDescription, error);
}

RCT_EXPORT_METHOD(storeRemove:(NSString *)storeId key:(NSString *)key resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  NSError *error = nil;
  if ([_stores remove:storeId key:key error:&error]) resolve(@YES);
  else reject(@"rentgen", error.localizedDescription, error);
}

RCT_EXPORT_METHOD(dbFiles:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  RGSQLiteFiles *sqlite = _sqlite;
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
    resolve([sqlite list]);
  });
}

RCT_EXPORT_METHOD(dbQuery:(NSString *)path sql:(NSString *)sql limit:(double)limit resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  RGSQLiteFiles *sqlite = _sqlite;
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
    NSError *error = nil;
    NSDictionary *out = [sqlite query:path sql:sql limit:(NSUInteger)MAX(1, limit) error:&error];
    if (out) resolve(out);
    else reject(@"rentgen", error.localizedDescription, error);
  });
}

@end
