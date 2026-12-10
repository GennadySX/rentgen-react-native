#import <React/RCTBridgeModule.h>
#import <QuartzCore/QuartzCore.h>
#import <UIKit/UIKit.h>
#import <mach/mach.h>

@interface RentgenNative : NSObject <RCTBridgeModule>
@end

static double RentgenCPU(NSUInteger *threadCount) {
  thread_array_t threads;
  mach_msg_type_number_t count = 0;
  if (task_threads(mach_task_self(), &threads, &count) != KERN_SUCCESS) return -1;
  double total = 0;
  for (mach_msg_type_number_t i = 0; i < count; i++) {
    thread_basic_info_data_t info;
    mach_msg_type_number_t infoCount = THREAD_BASIC_INFO_COUNT;
    if (thread_info(threads[i], THREAD_BASIC_INFO, (thread_info_t)&info, &infoCount) == KERN_SUCCESS
        && !(info.flags & TH_FLAGS_IDLE)) {
      total += info.cpu_usage / (double)TH_USAGE_SCALE * 100.0;
    }
    mach_port_deallocate(mach_task_self(), threads[i]);
  }
  vm_deallocate(mach_task_self(), (vm_address_t)threads, count * sizeof(thread_t));
  if (threadCount) *threadCount = count;
  return total;
}

static uint64_t RentgenFootprint(void) {
  task_vm_info_data_t info;
  mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
  if (task_info(mach_task_self(), TASK_VM_INFO, (task_info_t)&info, &count) != KERN_SUCCESS) return 0;
  return info.phys_footprint;
}

static void RentgenCountViews(UIView *view, NSUInteger *views) {
  (*views)++;
  for (UIView *sub in view.subviews) RentgenCountViews(sub, views);
}

static void RentgenCountLayers(CALayer *layer, NSUInteger *layers) {
  (*layers)++;
  for (CALayer *sub in layer.sublayers) RentgenCountLayers(sub, layers);
}

@implementation RentgenNative {
  CADisplayLink *_link;
  NSUInteger _frames;
  NSUInteger _janky;
  CFTimeInterval _lastFrame;
  CFTimeInterval _windowStart;
}

RCT_EXPORT_MODULE(RentgenNative)

+ (BOOL)requiresMainQueueSetup {
  return NO;
}

- (dispatch_queue_t)methodQueue {
  return dispatch_get_main_queue();
}

- (void)invalidate {
  [_link invalidate];
  _link = nil;
}

RCT_EXPORT_METHOD(start) {
  if (_link) return;
  _frames = 0;
  _janky = 0;
  _lastFrame = 0;
  _windowStart = CACurrentMediaTime();
  _link = [CADisplayLink displayLinkWithTarget:self selector:@selector(tick:)];
  [_link addToRunLoop:[NSRunLoop mainRunLoop] forMode:NSRunLoopCommonModes];
}

RCT_EXPORT_METHOD(stop) {
  [_link invalidate];
  _link = nil;
}

- (void)tick:(CADisplayLink *)link {
  CFTimeInterval now = link.timestamp;
  if (_lastFrame > 0) {
    CFTimeInterval expected = link.targetTimestamp - link.timestamp;
    if (expected <= 0) expected = link.duration > 0 ? link.duration : 1.0 / 60.0;
    if (now - _lastFrame > expected * 1.5) _janky++;
  }
  _lastFrame = now;
  _frames++;
}

RCT_EXPORT_METHOD(sample:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  NSMutableDictionary *out = [NSMutableDictionary new];
  CFTimeInterval now = CACurrentMediaTime();
  double seconds = MAX(now - _windowStart, 0.001);
  if (_link) {
    out[@"uiFps"] = @(_frames / seconds);
    out[@"janky"] = @(_frames > 0 ? (double)_janky / (double)_frames * 100.0 : 0);
  }
  _frames = 0;
  _janky = 0;
  _windowStart = now;
  out[@"maxFps"] = @([UIScreen mainScreen].maximumFramesPerSecond);

  NSUInteger threads = 0;
  double cpu = RentgenCPU(&threads);
  if (cpu >= 0) out[@"cpu"] = @(cpu);
  out[@"threads"] = @(threads);
  out[@"ramMB"] = @(RentgenFootprint() / 1048576.0);

  NSUInteger views = 0;
  NSUInteger layers = 0;
  NSMutableArray<UIWindow *> *windows = [NSMutableArray new];
  if (@available(iOS 13.0, *)) {
    for (UIScene *scene in [UIApplication sharedApplication].connectedScenes) {
      if ([scene isKindOfClass:[UIWindowScene class]]) [windows addObjectsFromArray:((UIWindowScene *)scene).windows];
    }
  }
  if (windows.count == 0) {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    [windows addObjectsFromArray:[UIApplication sharedApplication].windows];
#pragma clang diagnostic pop
  }
  for (UIWindow *window in windows) {
    if (window.hidden) continue;
    RentgenCountViews(window, &views);
    RentgenCountLayers(window.layer, &layers);
  }
  out[@"views"] = @(views);
  out[@"layers"] = @(layers);
  resolve(out);
}

@end
