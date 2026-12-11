#import "RentgenNative.h"
#import "RGFrameMonitor.h"
#import "RGProcessStats.h"
#import "RGViewCounter.h"

@implementation RentgenNative {
  RGFrameMonitor *_frames;
}

RCT_EXPORT_MODULE(RentgenNative)

+ (BOOL)requiresMainQueueSetup {
  return NO;
}

- (instancetype)init {
  if (self = [super init]) {
    _frames = [RGFrameMonitor new];
  }
  return self;
}

- (dispatch_queue_t)methodQueue {
  return dispatch_get_main_queue();
}

- (void)invalidate {
  [_frames stop];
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

@end
